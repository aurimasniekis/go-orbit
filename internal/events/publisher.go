package events

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/aurimasniekis/go-pulse/pkg/pulse"

	"github.com/aurimasniekis/go-orbit/internal/obs"
	"github.com/aurimasniekis/go-orbit/internal/store"
)

// Sink receives events. Retrying with the same id must be idempotent.
type Sink interface {
	Publish(ctx context.Context, subject, typ string, data json.RawMessage, id string, at time.Time) (duplicate bool, err error)
}

// PulseSink publishes to Pulse (NATS JetStream). The event id is sent as the
// message id, so the bus stores a repeated id once within its deduplication
// window.
type PulseSink struct{ C *pulse.Client }

// Publish implements Sink.
func (p PulseSink) Publish(ctx context.Context, subject, typ string, data json.RawMessage, id string, at time.Time) (bool, error) {
	ack, err := p.C.Publish(ctx, subject, typ, data, pulse.WithID(id), pulse.WithTime(at), pulse.WithContentType("application/json"))
	if err != nil {
		return false, err
	}
	return ack.Duplicate, nil
}

// PulseOptions configure the Pulse connection.
type PulseOptions struct {
	URL, CredsFile, CAFile, Source string
}

// ConnectPulse opens a Pulse client authenticated with a .creds file over TLS.
func ConnectPulse(o PulseOptions) (*pulse.Client, error) {
	opts := []pulse.Option{pulse.WithCredsFile(o.CredsFile), pulse.WithSource(o.Source), pulse.WithName(o.Source)}
	if o.CAFile != "" {
		opts = append(opts, pulse.WithCAFile(o.CAFile))
	}
	return pulse.Connect(o.URL, opts...)
}

// Publisher drains the outbox after commit. It never runs inside a business
// transaction, so an event is published only for a committed change, and a
// failed publish leaves the row for a retry with the same id.
type Publisher struct {
	DB          *store.DB
	Connect     func() (Sink, error) // lazily (re)connects; nil sink means disabled
	Now         func() time.Time
	MaxAttempts int
	Retention   time.Duration
	Log         *slog.Logger
	Metrics     *obs.Metrics

	mu   sync.Mutex
	sink Sink
}

type outboxRow struct {
	seq      int64
	id, typ  string
	subject  string
	at       int64
	payload  string
	attempts int
	next     int64
}

// Drain publishes due events in order and returns how many were published.
func (p *Publisher) Drain(ctx context.Context) (int, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.sink == nil {
		s, err := p.Connect()
		if err != nil {
			p.updateGauges(ctx)
			return 0, err // keep the outbox; try again on the next poll
		}
		p.sink = s
	}
	now := p.Now()
	rows, err := store.Query(ctx, p.DB.R, func(r store.Scanner) (outboxRow, error) {
		var o outboxRow
		err := r.Scan(&o.seq, &o.id, &o.typ, &o.subject, &o.at, &o.payload, &o.attempts, &o.next)
		return o, err
	}, `SELECT seq, id, type, subject, occurred_at, payload, attempts, next_attempt FROM event_outbox
		WHERE published_at IS NULL AND failed_at IS NULL ORDER BY seq LIMIT 200`)
	if err != nil {
		return 0, err
	}
	n := 0
	for _, o := range rows {
		if o.next > now.UnixMilli() {
			// Keep order: the oldest unpublished event is backing off, so
			// nothing after it goes out before it does.
			break
		}
		var env Envelope
		if err := json.Unmarshal([]byte(o.payload), &env); err != nil {
			p.markFailed(ctx, o, "invalid stored payload")
			continue
		}
		pctx, cancel := context.WithTimeout(ctx, 10*time.Second)
		_, err := p.sink.Publish(pctx, o.subject, o.typ, env.Data, o.id, time.UnixMilli(o.at).UTC())
		cancel()
		if err != nil {
			p.retry(ctx, o, err)
			// Keep order: stop at the first failure and retry later.
			break
		}
		if _, err := p.DB.W.ExecContext(ctx, `UPDATE event_outbox SET published_at = ?, attempts = attempts + 1, last_error = NULL WHERE seq = ?`, p.Now().UnixMilli(), o.seq); err != nil {
			return n, err
		}
		n++
		p.count("published")
	}
	if p.Retention > 0 {
		_, _ = p.DB.W.ExecContext(ctx, `DELETE FROM event_outbox WHERE published_at IS NOT NULL AND published_at < ?`, p.Now().Add(-p.Retention).UnixMilli())
	}
	p.updateGauges(ctx)
	return n, nil
}

func backoff(attempts int) time.Duration {
	d := time.Second << min(attempts, 9) // 1s .. ~8.5min
	return min(d, 5*time.Minute)
}

func (p *Publisher) retry(ctx context.Context, o outboxRow, cause error) {
	msg := "publish failed"
	if errors.Is(cause, context.DeadlineExceeded) {
		msg = "publish timed out"
	}
	attempts := o.attempts + 1
	if attempts >= p.MaxAttempts {
		p.markFailed(ctx, o, msg)
		return
	}
	if _, err := p.DB.W.ExecContext(ctx, `UPDATE event_outbox SET attempts = ?, next_attempt = ?, last_error = ? WHERE seq = ?`,
		attempts, p.Now().Add(backoff(attempts)).UnixMilli(), msg, o.seq); err != nil {
		p.Log.WarnContext(ctx, "events.retry_update_failed", "err", err)
	}
	p.count("retry")
	p.Log.WarnContext(ctx, "events.publish_failed", "event_id", o.id, "attempt", attempts)
	// Drop the connection; the next drain reconnects.
	p.sink = nil
}

func (p *Publisher) markFailed(ctx context.Context, o outboxRow, msg string) {
	if _, err := p.DB.W.ExecContext(ctx, `UPDATE event_outbox SET attempts = attempts + 1, failed_at = ?, last_error = ? WHERE seq = ?`, p.Now().UnixMilli(), msg, o.seq); err != nil {
		p.Log.WarnContext(ctx, "events.fail_update_failed", "err", err)
	}
	p.count("failed")
	p.Log.ErrorContext(ctx, "events.publish_gave_up", "event_id", o.id, "type", o.typ)
}

func (p *Publisher) count(outcome string) {
	if p.Metrics != nil {
		p.Metrics.EventsPublish.WithLabelValues(outcome).Inc()
	}
}

func (p *Publisher) updateGauges(ctx context.Context) {
	if p.Metrics == nil {
		return
	}
	var pending, failed sql.NullInt64
	_ = p.DB.R.QueryRowContext(ctx, `SELECT sum(published_at IS NULL AND failed_at IS NULL), sum(failed_at IS NOT NULL) FROM event_outbox`).Scan(&pending, &failed)
	p.Metrics.EventsPending.Set(float64(pending.Int64))
	p.Metrics.EventsFailed.Set(float64(failed.Int64))
}
