package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// TestCSPIconifyConnectOnly: the Iconify API hosts are allowed for connect-src
// and nowhere else.
func TestCSPIconifyConnectOnly(t *testing.T) {
	rec := httptest.NewRecorder()
	SecurityHeaders(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {})).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	policy := rec.Header().Get("Content-Security-Policy")
	for _, d := range strings.Split(policy, ";") {
		d = strings.TrimSpace(d)
		has := strings.Contains(d, "iconify.design")
		if strings.HasPrefix(d, "connect-src") != has {
			t.Fatalf("directive %q (iconify host present: %v) in %q", d, has, policy)
		}
	}
	if !strings.Contains(policy, "connect-src 'self' https://api.iconify.design https://api2.iconify.design;") {
		t.Fatalf("connect-src: %q", policy)
	}
}
