package api

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"

	"github.com/aurimasniekis/go-orbit/internal/auth"
)

// TestInternalErrorIsLoggedNotReturned (AUTH-07): an unmapped error is a
// generic 500 for the client and is logged with the operation and the
// request id.
func TestInternalErrorIsLoggedNotReturned(t *testing.T) {
	var logs bytes.Buffer
	r := chi.NewRouter()
	r.Use(RequestID)
	a := New(r, "test")
	a.Log = slog.New(slog.NewTextHandler(&logs, nil))
	Register(a, Op{ID: "explode", Method: http.MethodGet, Path: "/explode", Permission: auth.PermPublic},
		func(context.Context, *struct{}) (*struct{}, error) {
			return nil, errors.New("disk I/O error: database is locked")
		})
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/explode", nil))
	if rec.Code != http.StatusInternalServerError || strings.Contains(rec.Body.String(), "disk I/O") {
		t.Fatalf("response %d %s", rec.Code, rec.Body)
	}
	rid := rec.Header().Get("X-Request-Id")
	out := logs.String()
	if !strings.Contains(out, "disk I/O error") || !strings.Contains(out, "op=explode") || rid == "" || !strings.Contains(out, rid) {
		t.Fatalf("log %q (request id %q)", out, rid)
	}
}
