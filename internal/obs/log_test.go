package obs

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"
)

func TestLoggerRedactsAndCorrelates(t *testing.T) {
	var b bytes.Buffer
	log := NewLogger(&b, slog.LevelInfo, "json")
	ctx := WithRequestID(context.Background(), "req_1")
	log.InfoContext(ctx, "x",
		"token", "orb_abcdefgh_0123456789abcdefghij",
		"err", errors.New("call failed: Bearer abcdefghijklmnop"),
		"note", "key orb_abcdefgh_0123456789abcdefXYZ leaked",
		"token_count", 3)
	jctx := WithJob(context.Background(), "fx.refresh", "job_1")
	log.InfoContext(jctx, "y")
	out := b.String()
	for _, bad := range []string{"0123456789abcdef", "abcdefghijklmnop"} {
		if strings.Contains(out, bad) {
			t.Fatalf("secret leaked: %s", out)
		}
	}
	for _, want := range []string{`"request_id":"req_1"`, `"job":"fx.refresh"`, `"job_id":"job_1"`, `"token_count":3`} {
		if !strings.Contains(out, want) {
			t.Errorf("missing %s in %s", want, out)
		}
	}
}

func TestTextFormat(t *testing.T) {
	var b bytes.Buffer
	NewLogger(&b, slog.LevelInfo, "text").Info("hello")
	if !strings.Contains(b.String(), "msg=hello") {
		t.Fatal(b.String())
	}
}
