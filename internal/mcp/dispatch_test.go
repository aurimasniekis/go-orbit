package mcp

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

// TestDispatchNilHeaders: both dispatchers accept a nil header (Clone of a
// nil header is nil, and setting Content-Type on it used to panic).
func TestDispatchNilHeaders(t *testing.T) {
	var got http.Header
	h := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r.Header.Clone()
		_, _ = io.WriteString(w, `{"ok":true}`)
	})
	for _, tc := range []struct {
		name string
		d    Dispatcher
	}{
		{"in-process", InProcess{Handler: h}},
		{"remote", func() Dispatcher {
			srv := httptest.NewServer(h)
			t.Cleanup(srv.Close)
			return Remote{Endpoint: srv.URL, Client: srv.Client()}
		}()},
	} {
		t.Run(tc.name, func(t *testing.T) {
			status, body, err := tc.d.Do(context.Background(), http.MethodPost, "/items", nil, []byte(`{}`), nil)
			if err != nil || status != 200 || string(body) != `{"ok":true}` {
				t.Fatalf("%d %s %v", status, body, err)
			}
			if got.Get("Content-Type") != "application/json" {
				t.Fatalf("headers %v", got)
			}
		})
	}
}
