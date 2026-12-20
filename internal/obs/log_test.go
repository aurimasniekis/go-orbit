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

func TestRedactsOAuthSecrets(t *testing.T) {
	var b bytes.Buffer
	log := NewLogger(&b, slog.LevelInfo, "json")
	at := "orb_at_" + strings.Repeat("A", 43)
	rt := "orb_rt_" + strings.Repeat("B", 43)
	cs := "orb_cs_" + strings.Repeat("C", 43)
	up := "orb_up_" + strings.Repeat("D", 43)
	log.Info("x",
		"note", "tokens "+at+" "+rt+" and "+cs,
		"upload", "https://orbit.example.com/api/v1/uploads/"+up+"/photo.jpg",
		"url", "https://app.example.com/cb?code=CODEVALUE1&state=s1",
		"form", "grant_type=authorization_code&code=CODEVALUE2&code_verifier=VERIFIER1&refresh_token=REFRESH1",
		"code", "CODEVALUE3",
		"code_verifier", "VERIFIER2",
		"access_token", "ACCESS1",
		"status_code", "200",
		"error_code", "invalid_grant")
	out := b.String()
	for _, bad := range []string{"AAAAAAAA", "BBBBBBBB", "CCCCCCCC", "DDDDDDDD", "CODEVALUE", "VERIFIER", "REFRESH1", "ACCESS1"} {
		if strings.Contains(out, bad) {
			t.Fatalf("%s leaked: %s", bad, out)
		}
	}
	for _, want := range []string{"state=s1", `"status_code":"200"`, `"error_code":"invalid_grant"`, "grant_type=authorization_code"} {
		if !strings.Contains(out, want) {
			t.Errorf("over-redacted, missing %s in %s", want, out)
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
