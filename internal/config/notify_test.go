package config

import (
	"strings"
	"testing"
)

func TestNotifyAndTelegramValidation(t *testing.T) {
	const token = "123:secret-bot-token"
	tests := []struct {
		name  string
		env   map[string]string
		files map[string]string
		want  string // a problem; "" means valid
	}{
		{name: "telegram off needs nothing"},
		{name: "telegram without token", env: map[string]string{"ORBIT_TELEGRAM_ENABLED": "true"}, want: "telegram.bot_token: required"},
		{name: "token from env", env: map[string]string{"ORBIT_TELEGRAM_ENABLED": "true", "ORBIT_TELEGRAM_BOT_TOKEN": token}},
		{name: "token from file", env: map[string]string{"ORBIT_TELEGRAM_ENABLED": "true", "ORBIT_TELEGRAM_BOT_TOKEN_FILE": "/run/tg"},
			files: map[string]string{"/run/tg": token + "\n"}},
		{name: "unknown mode", env: map[string]string{"ORBIT_TELEGRAM_MODE": "push"}, want: "telegram.mode"},
		{name: "webhook without secret", env: map[string]string{"ORBIT_TELEGRAM_ENABLED": "true", "ORBIT_TELEGRAM_BOT_TOKEN": token,
			"ORBIT_TELEGRAM_MODE": "webhook", "ORBIT_HTTP_PUBLIC_URL": "https://orbit.example"}, want: "telegram.webhook_secret: required"},
		{name: "webhook secret charset", env: map[string]string{"ORBIT_TELEGRAM_ENABLED": "true", "ORBIT_TELEGRAM_BOT_TOKEN": token,
			"ORBIT_TELEGRAM_MODE": "webhook", "ORBIT_HTTP_PUBLIC_URL": "https://orbit.example", "ORBIT_TELEGRAM_WEBHOOK_SECRET": "no spaces"},
			want: "telegram.webhook_secret"},
		{name: "webhook needs https", env: map[string]string{"ORBIT_TELEGRAM_ENABLED": "true", "ORBIT_TELEGRAM_BOT_TOKEN": token,
			"ORBIT_TELEGRAM_MODE": "webhook", "ORBIT_TELEGRAM_WEBHOOK_SECRET": "abc_DEF-123"}, want: "webhook needs an https http.public_url"},
		{name: "webhook ok", env: map[string]string{"ORBIT_TELEGRAM_ENABLED": "true", "ORBIT_TELEGRAM_BOT_TOKEN": token,
			"ORBIT_TELEGRAM_MODE": "webhook", "ORBIT_HTTP_PUBLIC_URL": "https://orbit.example", "ORBIT_TELEGRAM_WEBHOOK_SECRET": "abc_DEF-123"}},
		{name: "poll timeout cap", env: map[string]string{"ORBIT_TELEGRAM_POLL_TIMEOUT": "2m"}, want: "telegram.poll_timeout"},
		{name: "max attempts", env: map[string]string{"ORBIT_NOTIFY_MAX_ATTEMPTS": "0"}, want: "notify.max_attempts"},
		{name: "reminder interval", env: map[string]string{"ORBIT_NOTIFY_REMINDER_INTERVAL": "0s"}, want: "notify.reminder_interval"},
		{name: "push subject", env: map[string]string{"ORBIT_PUSH_SUBJECT": "http://orbit.example"}, want: "push.subject"},
		{name: "push subject mailto", env: map[string]string{"ORBIT_PUSH_SUBJECT": "mailto:me@example.com"}, want: "push.subject"},
		{name: "push subject mail", env: map[string]string{"ORBIT_PUSH_SUBJECT": "me@example.com"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			l, err := Load(Options{LookupEnv: envFrom(tt.env), ReadFile: files(tt.files)})
			if tt.want == "" {
				if err != nil {
					t.Fatal(err)
				}
				if l.Config.Telegram.Enabled && l.Config.Telegram.BotToken != token {
					t.Fatalf("token %q", l.Config.Telegram.BotToken)
				}
				return
			}
			got := strings.Join(problems(t, err), "\n")
			if !strings.Contains(got, tt.want) {
				t.Fatalf("missing %q in:\n%s", tt.want, got)
			}
			if strings.Contains(got, token) || strings.Contains(got, "no spaces") {
				t.Fatalf("secret in problems:\n%s", got)
			}
		})
	}
}
