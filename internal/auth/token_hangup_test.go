package auth

import (
	"bytes"
	"context"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// A client that hangs up while its token is checked is not an error of
// Orbit: the request fails, but nothing is logged at ERROR.
func TestTokenCheckCutShortByClientIsNotLoggedAsError(t *testing.T) {
	s, _, sys, u := newTestService(t)
	raw, _, err := s.CreateToken(sys, CreateTokenInput{Name: "agent", Grants: []Permission{PermItemsRead}, OwnerID: u.ID})
	if err != nil {
		t.Fatal(err)
	}
	var logs bytes.Buffer
	s.log = slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	ctx, hangUp := context.WithCancel(context.Background())
	hangUp()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/items", nil).WithContext(ctx)
	req.Header.Set("Authorization", "Bearer "+raw)
	rec := httptest.NewRecorder()
	s.Middleware(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {})).ServeHTTP(rec, req)
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status %d, want the token check to fail: %s", rec.Code, logs.String())
	}
	if strings.Contains(logs.String(), "level=ERROR") {
		t.Fatalf("logged as an error: %s", logs.String())
	}
	if !strings.Contains(logs.String(), "cut short") {
		t.Fatalf("no record of the hang-up: %s", logs.String())
	}
}
