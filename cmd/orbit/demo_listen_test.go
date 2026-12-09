package main

import (
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/config"
)

// TestDemoListenOAuth: OAuth runs on a loopback demo and stays off elsewhere,
// and either way the demo's configuration is valid.
func TestDemoListenOAuth(t *testing.T) {
	for _, tc := range []struct {
		listen string
		oauth  bool
	}{
		{"127.0.0.1:8080", true},
		{"localhost:8080", true},
		{"[::1]:8080", true},
		{"0.0.0.0:8080", false},
		{":8080", false},
		{"192.0.2.10:8080", false},
	} {
		t.Run(tc.listen, func(t *testing.T) {
			if got := demoListenIsLoopback(tc.listen); got != tc.oauth {
				t.Fatalf("loopback = %v, want %v", got, tc.oauth)
			}
			cfg := config.Defaults()
			cfg.HTTP.Listen = tc.listen
			cfg.HTTP.ManagementListen = ""
			cfg.HTTP.PublicURL = "http://" + tc.listen
			cfg.Auth.CookieSecure = false
			cfg.MCP.OAuth.Enabled = demoListenIsLoopback(tc.listen)
			if err := cfg.Validate(); err != nil {
				t.Fatalf("config for %s: %v", tc.listen, err)
			}
		})
	}
}
