package auth

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

// The audience check compares the decoded path, but routers use RawPath: a
// request whose path only decodes to the MCP path is not the MCP endpoint.
func TestOAuthBearerRequiresExactMCPPath(t *testing.T) {
	e := newOAuthEnv(t)
	e.s.o.OAuth.Enabled = true
	cn := e.connect(e.admin)
	for name, tc := range map[string]struct {
		target string
		ok     bool
	}{
		"exact":                   {"https://orbit.example.com/api/v1/mcp", true},
		"query":                   {"https://orbit.example.com/api/v1/mcp?x=1", true},
		"encoded letter":          {"https://orbit.example.com/api/v1/mc%70", false},
		"encoded first letter":    {"https://orbit.example.com/api/v1/%6dcp", false},
		"encoded slash":           {"https://orbit.example.com/api%2Fv1/mcp", false},
		"encoded with same value": {"https://orbit.example.com/api/v1/mcp%2F", false},
		"trailing slash":          {"https://orbit.example.com/api/v1/mcp/", false},
		"other route":             {"https://orbit.example.com/api/v1/items", false},
	} {
		r := httptest.NewRequest(http.MethodPost, tc.target, nil)
		_, _, err := e.s.authenticateOAuthBearer(context.Background(), r, cn.tokens.AccessToken)
		if tc.ok && err != nil {
			t.Errorf("%s: %v", name, err)
		}
		if !tc.ok && !errors.Is(err, ErrOAuthAudience) {
			t.Errorf("%s: %v, want ErrOAuthAudience", name, err)
		}
	}
}
