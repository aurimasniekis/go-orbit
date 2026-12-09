package rules

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/aurimasniekis/go-pulse/pkg/pulse"
	"github.com/nats-io/nats.go/jetstream"

	"github.com/aurimasniekis/go-orbit/internal/events"
)

// ruleset is the compiled set of enabled rules, swapped atomically.
type ruleset struct {
	byFilter map[string][]*compiled
	// broken holds enabled rules whose expressions no longer compile (for
	// example after an upgrade removed a helper); they never run.
	broken map[string]string
}

// consumer is one running durable subscription.
type consumer struct {
	filter string
	sub    *pulse.Subscription
}

// Manager keeps one durable consumer per distinct subject filter of the
// enabled rules and routes events to the compiled rules.
type Manager struct {
	Conn *events.Conn
	DB   interface {
		enabled(ctx context.Context) ([]Rule, error)
	}
	Proc    *Processor
	Stream  string
	AckWait time.Duration
	// SubscribeTimeout bounds creating or binding one consumer; a missing
	// grant shows up as this timeout (default 10 s).
	SubscribeTimeout time.Duration
	Log              *slog.Logger
	// Enabled is events.pulse.enabled; when false no consumer runs.
	Enabled bool

	set   atomic.Pointer[ruleset]
	mu    sync.Mutex
	subs  map[string]*consumer
	cache map[string]*compiled // "<id>@<revision>"
	// orphans are durables to delete once connected again.
	orphans map[string]bool
	errs    map[string]string // filter -> last subscribe or delivery error (redacted)
	kick    chan struct{}
}

// NewManager creates a manager.
func NewManager(svc *Service, proc *Processor, conn *events.Conn, enabled bool, log *slog.Logger) *Manager {
	m := &Manager{Conn: conn, DB: ruleSource{svc}, Proc: proc, Stream: pulse.DefaultStream, AckWait: 30 * time.Second, Log: log, Enabled: enabled,
		subs: map[string]*consumer{}, cache: map[string]*compiled{}, orphans: map[string]bool{}, errs: map[string]string{}, kick: make(chan struct{}, 1)}
	m.set.Store(&ruleset{byFilter: map[string][]*compiled{}, broken: map[string]string{}})
	return m
}

type ruleSource struct{ s *Service }

func (r ruleSource) enabled(ctx context.Context) ([]Rule, error) { return enabledRules(ctx, r.s.DB.R) }

// Changed asks the watcher to reconcile soon (rule saved or deleted).
func (m *Manager) Changed() {
	select {
	case m.kick <- struct{}{}:
	default:
	}
}

// Watch reconciles whenever rules change, until ctx ends.
func (m *Manager) Watch(ctx context.Context) error {
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-m.kick:
			if err := m.Reconcile(ctx); err != nil {
				m.Log.WarnContext(ctx, "pulse.reconcile_failed", "err", Redact(err))
			}
		}
	}
}

// Reload compiles the enabled rules (each revision once) and swaps them in.
func (m *Manager) Reload(ctx context.Context) error {
	list, err := m.DB.enabled(ctx)
	if err != nil {
		return err
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	next := &ruleset{byFilter: map[string][]*compiled{}, broken: map[string]string{}}
	cache := map[string]*compiled{}
	for _, r := range list {
		key := fmt.Sprintf("%s@%d", r.ID, r.Revision)
		c, ok := m.cache[key]
		if !ok {
			var issues []ExprIssue
			c, issues = compileRule(r)
			if len(issues) > 0 {
				next.broken[r.ID] = issues[0].Field + ": " + issues[0].Message
				continue
			}
		}
		cache[key] = c
		next.byFilter[r.Subject] = append(next.byFilter[r.Subject], c)
	}
	m.cache = cache
	m.set.Store(next)
	return nil
}

func closed(s *pulse.Subscription) bool {
	select {
	case <-s.Closed():
		return true
	default:
		return false
	}
}

// Reconcile reloads the rules and starts and stops consumers to match: one
// per distinct filter, created with OnlyNew the first time and resumed after
// that. A consumer whose filter no longer has an enabled rule is stopped and
// deleted, so re-enabling a rule later does not replay what arrived while it
// was off.
func (m *Manager) Reconcile(ctx context.Context) error {
	if err := m.Reload(ctx); err != nil {
		return err
	}
	if !m.Enabled {
		return nil
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	want := m.set.Load().byFilter
	for f, c := range m.subs {
		if _, ok := want[f]; ok && !closed(c.sub) {
			continue
		}
		c.sub.Stop()
		delete(m.subs, f)
		if _, ok := want[f]; !ok {
			m.orphans[c.sub.Consumer()] = true
			delete(m.errs, f)
		}
	}
	for f := range m.errs {
		if _, ok := want[f]; !ok {
			delete(m.errs, f)
		}
	}
	if len(want) == 0 && len(m.orphans) == 0 {
		return nil
	}
	cl, err := m.Conn.Client()
	if err != nil {
		return err
	}
	for name := range m.orphans {
		dctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		err := cl.JetStream().DeleteConsumer(dctx, m.Stream, name)
		cancel()
		if err == nil || errors.Is(err, jetstream.ErrConsumerNotFound) {
			delete(m.orphans, name)
		}
	}
	var errs []error
	for _, f := range sortedKeys(want) {
		if _, ok := m.subs[f]; ok {
			continue
		}
		timeout := m.SubscribeTimeout
		if timeout <= 0 {
			timeout = 10 * time.Second
		}
		sctx, cancel := context.WithTimeout(ctx, timeout)
		sub, err := cl.Subscribe(sctx, f, m.handler(f), pulse.Durable(DurableName(f)), pulse.OnlyNew(), pulse.AckWait(m.AckWait),
			pulse.FromStream(m.Stream), pulse.OnError(m.onError(f)))
		cancel()
		if err != nil {
			m.errs[f] = Redact(err)
			m.Conn.Report(err)
			errs = append(errs, fmt.Errorf("subscribe %s: %w", f, err))
			continue
		}
		delete(m.errs, f)
		m.subs[f] = &consumer{filter: f, sub: sub}
	}
	return errors.Join(errs...)
}

// handler routes one consumer's events to the rules with that filter, as
// compiled at delivery time.
func (m *Manager) handler(filter string) pulse.Handler {
	return func(ctx context.Context, e pulse.Event) error {
		list := m.set.Load().byFilter[filter]
		if len(list) == 0 {
			return nil
		}
		return m.Proc.Handle(ctx, list, FromPulse(e))
	}
}

func (m *Manager) onError(filter string) func(pulse.Event, error) {
	return func(e pulse.Event, err error) {
		var pe *permanentError
		if errors.As(err, &pe) {
			// A permanent rule failure: already in the event log.
			return
		}
		m.mu.Lock()
		m.errs[filter] = Redact(err)
		m.mu.Unlock()
		m.Log.Warn("pulse.consumer_error", "filter", filter, "event_id", e.ID, "err", Redact(err))
	}
}

// Stop stops every consumer (positions stay on the server) and waits briefly
// for handlers in flight.
func (m *Manager) Stop() {
	m.mu.Lock()
	subs := make([]*consumer, 0, len(m.subs))
	for f, c := range m.subs {
		subs = append(subs, c)
		delete(m.subs, f)
	}
	m.mu.Unlock()
	for _, c := range subs {
		c.sub.Stop()
		select {
		case <-c.sub.Closed():
		case <-time.After(2 * time.Second):
		}
	}
}

// ConsumerStatus describes one durable consumer.
type ConsumerStatus struct {
	Filter      string   `json:"filter"`
	DurableName string   `json:"durable_name" doc:"Durable grant name the Pulse client needs on this filter."`
	Rules       []string `json:"rules" doc:"Ids of the enabled rules using it."`
	Running     bool     `json:"running"`
	Pending     *uint64  `json:"pending,omitempty" doc:"Events waiting to be delivered (lag), when Pulse reported it."`
	AckPending  *int     `json:"ack_pending,omitempty" doc:"Events delivered but not yet acknowledged."`
	Error       string   `json:"error,omitempty" doc:"Last subscribe or delivery error (redacted)."`
}

// Consumers reports every wanted consumer, with lag when connected.
func (m *Manager) Consumers(ctx context.Context) []ConsumerStatus {
	set := m.set.Load()
	m.mu.Lock()
	type running struct{ name string }
	subs := map[string]running{}
	for f, c := range m.subs {
		if !closed(c.sub) {
			subs[f] = running{name: c.sub.Consumer()}
		}
	}
	errs := map[string]string{}
	for f, e := range m.errs {
		errs[f] = e
	}
	m.mu.Unlock()
	out := []ConsumerStatus{}
	for _, f := range sortedKeys(set.byFilter) {
		cs := ConsumerStatus{Filter: f, DurableName: DurableName(f), Rules: []string{}, Error: errs[f]}
		for _, c := range set.byFilter[f] {
			cs.Rules = append(cs.Rules, c.rule.ID)
		}
		if r, ok := subs[f]; ok {
			cs.Running = true
			if cl, err := m.Conn.Client(); err == nil {
				ictx, cancel := context.WithTimeout(ctx, 2*time.Second)
				if cons, err := cl.JetStream().Consumer(ictx, m.Stream, r.name); err == nil {
					if info, err := cons.Info(ictx); err == nil {
						pending, ack := info.NumPending, info.NumAckPending
						cs.Pending, cs.AckPending = &pending, &ack
					}
				}
				cancel()
			}
		}
		out = append(out, cs)
	}
	return out
}

// Broken lists enabled rules that do not compile (id -> problem).
func (m *Manager) Broken() map[string]string { return m.set.Load().broken }

// Redact turns a connection or subscription error into a short message
// without addresses, credentials or file contents.
func Redact(err error) string {
	if err == nil {
		return ""
	}
	s := err.Error()
	l := strings.ToLower(s)
	switch {
	case errors.Is(err, events.ErrNotConnected):
		return "not connected to Pulse"
	case strings.Contains(l, "read creds"), strings.Contains(l, "creds are required"), strings.Contains(l, "pulse client tag"):
		return "cannot use the creds file (events.pulse.creds_file): it is missing, unreadable or not a Pulse client's creds"
	case strings.Contains(l, "authorization violation"), strings.Contains(l, "authentication"), strings.Contains(l, "user authentication expired"):
		return "Pulse refused the credentials"
	case strings.Contains(l, "permissions violation"):
		return "Pulse denied the request: check the client's grants (durable on each rule filter, publish:evt.orbit.>)"
	case errors.Is(err, context.DeadlineExceeded), strings.Contains(l, "timeout"), strings.Contains(l, "timed out"):
		return "timed out: check the client's grants (a missing grant shows up as a timeout) and the server address"
	case strings.Contains(l, "no servers available"), strings.Contains(l, "connection refused"), strings.Contains(l, "no such host"),
		strings.Contains(l, "dial"):
		return "cannot reach the Pulse server"
	case strings.Contains(l, "tls"), strings.Contains(l, "x509"), strings.Contains(l, "certificate"):
		return "TLS handshake with Pulse failed (events.pulse.ca_file)"
	case strings.Contains(l, "consumer"):
		return "the durable consumer could not be created or read"
	}
	return "Pulse error"
}
