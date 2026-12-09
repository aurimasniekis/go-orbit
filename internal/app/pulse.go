package app

import (
	"errors"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/events"
	"github.com/aurimasniekis/go-orbit/internal/httpapi"
	"github.com/aurimasniekis/go-orbit/internal/rules"
)

// PulseFeature holds the Pulse connection shared by the outbox publisher and
// the inbound rule consumers, the rule service, the event log and the
// consumer manager. Conn is nil when Pulse is disabled.
type PulseFeature struct {
	Conn    *events.Conn
	Rules   *rules.Service
	Log     *rules.Log
	Manager *rules.Manager
	Status  *rules.StatusSource
}

// wirePulse builds Pulse inbound rules. Rules can be edited and dry-run
// whether or not Pulse is enabled; consumers run only when it is (and fail
// closed, reporting not_connected, while the connection or creds are
// missing). It needs the item service (wireCore runs first).
func wirePulse(a *App, s *Services) error {
	if a == nil {
		s.registrars = append(s.registrars, (&httpapi.Pulse{}).Register)
		return nil
	}
	if s.Items == nil {
		return errors.New("pulse: the item service is not wired")
	}
	p := a.Cfg.Events.Pulse
	f := &PulseFeature{Rules: rules.New(s.Deps), Log: &rules.Log{Deps: s.Deps, Keep: p.LogKeep, PayloadBytes: p.LogPayload}}
	if p.Enabled {
		f.Conn = &events.Conn{Opts: events.PulseOptions{URL: p.URL, CredsFile: p.CredsFile, CAFile: p.CAFile, Source: p.Source}, Now: a.Clock.Now}
	}
	proc := &rules.Processor{Deps: s.Deps, Items: s.Items, Log: f.Log, Logger: a.Log}
	f.Manager = rules.NewManager(f.Rules, proc, f.Conn, p.Enabled, a.Log)
	f.Rules.OnChange = f.Manager.Changed
	f.Status = &rules.StatusSource{Enabled: p.Enabled, URL: p.URL, Source: p.Source, IncludeBody: p.IncludeBody, DB: a.DB, Conn: f.Conn,
		Manager: f.Manager}
	s.Pulse = f
	s.registrars = append(s.registrars, (&httpapi.Pulse{Rules: f.Rules, Log: f.Log, Status: f.Status}).Register)

	a.onShutdown = append(a.onShutdown, func() {
		f.Manager.Stop()
		if f.Conn != nil {
			f.Conn.Close()
		}
	})
	a.RegisterJob(Job{Name: "pulse.rules.reconcile", Interval: 30 * time.Second, RunAtStart: true, Run: f.Manager.Reconcile})
	// Reconciles right after a rule changes; runs until shutdown.
	a.RegisterJob(Job{Name: "pulse.rules.watch", Interval: time.Hour, RunAtStart: true, Run: f.Manager.Watch})
	a.RegisterJob(Job{Name: "pulse.log.prune", Interval: 10 * time.Minute, RunAtStart: true, Run: f.Log.Prune})
	return nil
}
