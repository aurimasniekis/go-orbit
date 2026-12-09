package config

import (
	"fmt"
	"net/netip"
	"strings"
	"time"
)

// Calendar configures calendar promotion (CalDAV and Google Calendar).
type Calendar struct {
	PollInterval    time.Duration  `yaml:"poll_interval" desc:"How often the calendar worker writes queued event changes."`
	MaxAttempts     int            `yaml:"max_attempts" desc:"Attempts, with exponential backoff, before a failing event write is marked error."`
	DefaultDuration time.Duration  `yaml:"default_duration" desc:"Length of an event for an item with only a due time, or a start time without an end (1m-24h)."`
	Completed       string         `yaml:"completed" desc:"What completing a promoted item does to its event: mark (prefix the title with a check mark) or keep (leave it)."`
	AllowedCIDRs    []string       `yaml:"allowed_cidrs" desc:"Private address ranges (CIDR) CalDAV servers may be reached on, e.g. a home Nextcloud or Radicale at 192.168.1.0/24. Link-local and cloud metadata addresses stay blocked."`
	Google          CalendarGoogle `yaml:"google"`
}

// CalendarGoogle configures the Google Calendar OAuth client.
type CalendarGoogle struct {
	ClientID         string `yaml:"client_id" desc:"OAuth client id of a Google Cloud web application client. Empty disables Google Calendar."`
	ClientSecret     string `yaml:"client_secret" secret:"true" desc:"OAuth client secret (environment only)."`
	ClientSecretFile string `yaml:"client_secret_file" desc:"File containing calendar.google.client_secret."`
	AuthURL          string `yaml:"auth_url" desc:"Google OAuth authorization endpoint."`
	TokenURL         string `yaml:"token_url" desc:"Google OAuth token endpoint."`
	RevokeURL        string `yaml:"revoke_url" desc:"Google OAuth token revocation endpoint (called when an account is disconnected)."`
	APIBaseURL       string `yaml:"api_base_url" desc:"Google Calendar API base URL."`
}

// Configured reports whether Google Calendar can be connected.
func (g CalendarGoogle) Configured() bool { return g.ClientID != "" && g.ClientSecret != "" }

func calendarDefaults() Calendar {
	return Calendar{PollInterval: 5 * time.Second, MaxAttempts: 8, DefaultDuration: time.Hour, Completed: "mark",
		Google: CalendarGoogle{ //nolint:gosec // G101: Google's public endpoint URLs, not credentials
			AuthURL:    "https://accounts.google.com/o/oauth2/v2/auth",
			TokenURL:   "https://oauth2.googleapis.com/token",
			RevokeURL:  "https://oauth2.googleapis.com/revoke",
			APIBaseURL: "https://www.googleapis.com/calendar/v3",
		}}
}

// validateCalendar checks the calendar keys.
func (c *Config) validateCalendar() []error {
	var errs []error
	add := func(key, format string, a ...any) {
		errs = append(errs, fmt.Errorf("%s: %s", key, fmt.Sprintf(format, a...)))
	}
	k := c.Calendar
	if k.PollInterval <= 0 {
		add("calendar.poll_interval", "must be a positive duration")
	}
	if k.MaxAttempts < 1 || k.MaxAttempts > 50 {
		add("calendar.max_attempts", "must be between 1 and 50")
	}
	if k.DefaultDuration < time.Minute || k.DefaultDuration > 24*time.Hour {
		add("calendar.default_duration", "must be between 1m and 24h")
	}
	if k.Completed != "mark" && k.Completed != "keep" {
		add("calendar.completed", "must be mark or keep (got %q)", k.Completed)
	}
	for _, p := range k.AllowedCIDRs {
		if _, err := netip.ParsePrefix(p); err != nil {
			add("calendar.allowed_cidrs", "invalid CIDR %q", p)
		}
	}
	g := k.Google
	if (g.ClientID == "") != (g.ClientSecret == "") {
		add("calendar.google", "client_id and client_secret go together (set %sCALENDAR_GOOGLE_CLIENT_SECRET or calendar.google.client_secret_file)", EnvPrefix)
	}
	for key, u := range map[string]string{"calendar.google.auth_url": g.AuthURL, "calendar.google.token_url": g.TokenURL,
		"calendar.google.revoke_url": g.RevokeURL, "calendar.google.api_base_url": g.APIBaseURL} {
		if !strings.HasPrefix(u, "https://") && !strings.HasPrefix(u, "http://") {
			add(key, "must be an http(s) URL")
		}
	}
	return errs
}
