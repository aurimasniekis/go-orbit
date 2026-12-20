// Package obs provides structured logging with secret redaction and
// request/job correlation, Prometheus metrics and health endpoints.
package obs

import (
	"context"
	"io"
	"log/slog"
	"regexp"
	"strings"
)

// Redacted replaces secret-looking values.
const Redacted = "[REDACTED]"

var sensitiveKeys = []string{
	"token", "secret", "password", "passwd", "api_key", "apikey", "authorization",
	"cookie", "credential", "private_key", "access_key", "refresh",
}

// sensitiveExactKeys are secret only as whole field names (OAuth
// authorization codes and PKCE verifiers); "code" inside status_code is not.
var sensitiveExactKeys = []string{"code", "code_verifier", "authorization_code"}

// secretPatterns match common credential formats that might slip into log
// strings (error messages, URLs).
var secretPatterns = []*regexp.Regexp{
	regexp.MustCompile(`(?i)bearer\s+[A-Za-z0-9._~+/=-]{8,}`),
	regexp.MustCompile(`sk-(?:ant-|proj-|or-)?[A-Za-z0-9_-]{12,}`),
	regexp.MustCompile(`(?i)bot[0-9]{5,}:[A-Za-z0-9_-]{20,}`),
	regexp.MustCompile(`(?i)(api[_-]?key|token|secret|password|\bcode_verifier|\bcode)=([^&\s"']+)`),
	regexp.MustCompile(`(?:user|team)-[A-Za-z0-9]{20,}`),
	regexp.MustCompile(`gh[pousr]_[A-Za-z0-9]{20,}`),
	regexp.MustCompile(`xai-[A-Za-z0-9]{20,}`),
	regexp.MustCompile(`AIza[0-9A-Za-z_-]{30,}`),
	regexp.MustCompile(`orb_[a-z2-7]{8}_[A-Za-z0-9_-]{16,}`),     // Orbit API tokens
	regexp.MustCompile(`orb_(?:at|rt|cs|up)_[A-Za-z0-9_-]{16,}`), // Orbit OAuth access/refresh tokens, client secrets, upload links
	regexp.MustCompile(`whsec_[A-Za-z0-9_-]{16,}`),               // Orbit webhook signing secrets
	regexp.MustCompile(`-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----`),
}

// RedactString masks secret-looking substrings.
func RedactString(s string) string {
	for _, re := range secretPatterns {
		s = re.ReplaceAllStringFunc(s, func(m string) string {
			if i := strings.IndexByte(m, '='); i > 0 && re == secretPatterns[3] {
				return m[:i+1] + Redacted
			}
			return Redacted
		})
	}
	return s
}

func isSensitiveKey(k string) bool {
	k = strings.ToLower(k)
	for _, s := range sensitiveExactKeys {
		if k == s {
			return true
		}
	}
	for _, s := range sensitiveKeys {
		if strings.Contains(k, s) {
			return true
		}
	}
	return false
}

// redactAttr is a slog ReplaceAttr function.
func redactAttr(_ []string, a slog.Attr) slog.Attr {
	if a.Key == slog.TimeKey && a.Value.Kind() == slog.KindTime {
		return slog.Time(slog.TimeKey, a.Value.Time().UTC())
	}
	if isSensitiveKey(a.Key) && a.Value.Kind() != slog.KindGroup {
		// Keys such as "token_count" are not secrets; allow numeric values.
		switch a.Value.Kind() {
		case slog.KindInt64, slog.KindUint64, slog.KindFloat64, slog.KindBool, slog.KindDuration:
			return a
		}
		return slog.String(a.Key, Redacted)
	}
	if a.Value.Kind() == slog.KindString {
		return slog.String(a.Key, RedactString(a.Value.String()))
	}
	if a.Value.Kind() == slog.KindAny {
		if err, ok := a.Value.Any().(error); ok {
			return slog.String(a.Key, RedactString(err.Error()))
		}
	}
	return a
}

// NewLogger creates a logger with stable field names and redaction. format is
// "json" (default) or "text".
func NewLogger(w io.Writer, level slog.Level, format string) *slog.Logger {
	opts := &slog.HandlerOptions{Level: level, ReplaceAttr: redactAttr}
	var h slog.Handler = slog.NewJSONHandler(w, opts)
	if format == "text" {
		h = slog.NewTextHandler(w, opts)
	}
	return slog.New(&contextHandler{Handler: h}).With("service", "orbit")
}

type ctxKey int

const (
	requestIDKey ctxKey = iota + 1
	jobKey
)

// WithJob marks ctx as belonging to one background job run. Background log
// lines carry job and job_id where request lines carry request_id.
func WithJob(ctx context.Context, job, jobID string) context.Context {
	return context.WithValue(ctx, jobKey, [2]string{job, jobID})
}

// WithRequestID stores a request ID on the context.
func WithRequestID(ctx context.Context, id string) context.Context {
	return context.WithValue(ctx, requestIDKey, id)
}

// RequestID returns the context request ID.
func RequestID(ctx context.Context) string {
	v, _ := ctx.Value(requestIDKey).(string)
	return v
}

// contextHandler adds request_id from the context to every record.
type contextHandler struct {
	slog.Handler
}

func (h *contextHandler) Handle(ctx context.Context, r slog.Record) error {
	if id := RequestID(ctx); id != "" {
		r.AddAttrs(slog.String("request_id", id))
	}
	if j, ok := ctx.Value(jobKey).([2]string); ok {
		r.AddAttrs(slog.String("job", j[0]), slog.String("job_id", j[1]))
	}
	return h.Handler.Handle(ctx, r)
}

func (h *contextHandler) WithAttrs(attrs []slog.Attr) slog.Handler {
	return &contextHandler{Handler: h.Handler.WithAttrs(attrs)}
}

func (h *contextHandler) WithGroup(name string) slog.Handler {
	return &contextHandler{Handler: h.Handler.WithGroup(name)}
}

// ParseLevel parses debug|info|warn|error.
func ParseLevel(s string) slog.Level {
	switch strings.ToLower(s) {
	case "debug":
		return slog.LevelDebug
	case "warn", "warning":
		return slog.LevelWarn
	case "error":
		return slog.LevelError
	default:
		return slog.LevelInfo
	}
}
