package app

import (
	"strings"
	"testing"
)

// TestFeatureOrder keeps the explicit wiring order valid: every slice comes
// after the slices it needs, and the check itself catches misordering.
func TestFeatureOrder(t *testing.T) {
	if err := checkFeatureOrder(features); err != nil {
		t.Fatal(err)
	}
	noop := func(*App, *Services) error { return nil }
	for _, tc := range []struct {
		name string
		fs   []feature
		want string
	}{
		{"needs a later slice", []feature{{name: "calendar", needs: []string{"core"}, wire: noop}, {name: "core", wire: noop}}, "wired after it"},
		{"unknown dependency", []feature{{name: "core", wire: noop}, {name: "x", needs: []string{"nope"}, wire: noop}}, "unknown feature"},
		{"duplicate", []feature{{name: "core", wire: noop}, {name: "core", wire: noop}}, "listed twice"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := checkFeatureOrder(tc.fs)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("got %v, want %q", err, tc.want)
			}
		})
	}
}

// TestWiringIsOrderSafe wires the real slices in the listed order (with and
// without an App) and checks that each slice that needs the item service
// fails with an error, not a panic, when wired before core.
func TestWiringIsOrderSafe(t *testing.T) {
	a := newTestApp(t)
	for _, name := range []string{"items", "views", "attachments", "notifications", "pulse", "calendar"} {
		ok := map[string]bool{"items": a.Svc.Items != nil, "views": a.Svc.Views != nil, "attachments": a.Svc.Attachments != nil,
			"notifications": a.Svc.Notifications != nil, "pulse": a.Svc.Pulse != nil, "calendar": a.Svc.Calendar != nil}[name]
		if !ok {
			t.Errorf("service %s not wired", name)
		}
	}
	if a.Svc.Notifications.Reminders.Calendar == nil {
		t.Error("reminders are not told about calendar links")
	}
	// The OpenAPI shells wire without an App in the same order.
	if s := emptyServices(); len(s.registrars) < len(features) {
		t.Errorf("%d registrars for %d features", len(s.registrars), len(features))
	}
	for _, f := range features {
		if len(f.needs) == 0 {
			continue
		}
		s := &Services{Deps: a.Svc.Deps}
		func() {
			defer func() {
				if r := recover(); r != nil {
					t.Errorf("%s wired before its needs panicked: %v", f.name, r)
				}
			}()
			if err := f.wire(a, s); err == nil {
				t.Errorf("%s wired without %v", f.name, f.needs)
			}
		}()
	}
}
