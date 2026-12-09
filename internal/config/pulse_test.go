package config

import (
	"strings"
	"testing"
)

func TestPulseLogAndWebhookCIDRValidation(t *testing.T) {
	tests := []struct {
		name string
		env  map[string]string
		want string // a problem; "" means valid
	}{
		{name: "defaults"},
		{name: "cidrs", env: map[string]string{"ORBIT_WEBHOOKS_ALLOWED_CIDRS": "192.168.1.0/24, 10.0.0.0/8,fd00::/8"}},
		{name: "bad cidr", env: map[string]string{"ORBIT_WEBHOOKS_ALLOWED_CIDRS": "192.168.1.0/24,192.168.1.300/24"},
			want: `webhooks.allowed_cidrs: invalid CIDR "192.168.1.300/24"`},
		{name: "address without prefix", env: map[string]string{"ORBIT_WEBHOOKS_ALLOWED_CIDRS": "192.168.1.10"}, want: "webhooks.allowed_cidrs"},
		{name: "log keep zero", env: map[string]string{"ORBIT_EVENTS_PULSE_LOG_KEEP": "0"}, want: "events.pulse.log_keep"},
		{name: "log keep max", env: map[string]string{"ORBIT_EVENTS_PULSE_LOG_KEEP": "1000000"}},
		{name: "payload too large", env: map[string]string{"ORBIT_EVENTS_PULSE_LOG_PAYLOAD_BYTES": "2000000"}, want: "events.pulse.log_payload_bytes"},
		{name: "payload off", env: map[string]string{"ORBIT_EVENTS_PULSE_LOG_PAYLOAD_BYTES": "0"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			l, err := Load(Options{LookupEnv: envFrom(tt.env), ReadFile: files(nil)})
			if tt.want == "" {
				if err != nil {
					t.Fatal(err)
				}
				if p := l.Config.Events.Pulse; p.IncludeBody || p.LogKeep < 1 {
					t.Fatalf("pulse defaults %+v", p)
				}
				return
			}
			if got := strings.Join(problems(t, err), "\n"); !strings.Contains(got, tt.want) {
				t.Fatalf("missing %q in:\n%s", tt.want, got)
			}
		})
	}
}
