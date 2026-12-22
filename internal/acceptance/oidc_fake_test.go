package acceptance_test

import (
	"crypto/rand"
	"crypto/rsa"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/go-jose/go-jose/v4"
	"github.com/go-jose/go-jose/v4/jwt"
)

// fakeIdP is a minimal OIDC provider: discovery, JWKS and a token endpoint
// that issues an RS256 ID token for the configured subject and the nonce
// remembered from the authorisation request.
type fakeIdP struct {
	srv     *httptest.Server
	key     *rsa.PrivateKey
	mu      sync.Mutex
	subject string
	nonces  map[string]string // code -> nonce
	// wrongAudience makes the next token unverifiable.
	wrongAudience bool
	// now dates the tokens; Orbit judges them by its own clock.
	now func() time.Time
}

func newFakeIdP(t *testing.T) *fakeIdP {
	t.Helper()
	k, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	f := &fakeIdP{key: k, subject: "subject-123", nonces: map[string]string{}, now: time.Now}
	mux := http.NewServeMux()
	f.srv = httptest.NewServer(mux)
	t.Cleanup(f.srv.Close)
	mux.HandleFunc("/.well-known/openid-configuration", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"issuer": f.srv.URL, "authorization_endpoint": f.srv.URL + "/authorize", "token_endpoint": f.srv.URL + "/token",
			"jwks_uri": f.srv.URL + "/jwks", "id_token_signing_alg_values_supported": []string{"RS256"},
		})
	})
	mux.HandleFunc("/jwks", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(jose.JSONWebKeySet{Keys: []jose.JSONWebKey{{Key: &k.PublicKey, KeyID: "k1", Algorithm: "RS256", Use: "sig"}}})
	})
	mux.HandleFunc("/token", func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		if r.Form.Get("code_verifier") == "" {
			http.Error(w, `{"error":"invalid_request"}`, http.StatusBadRequest)
			return
		}
		f.mu.Lock()
		nonce := f.nonces[r.Form.Get("code")]
		aud := "orbit"
		if f.wrongAudience {
			aud = "someone-else"
		}
		sub := f.subject
		f.mu.Unlock()
		sig, _ := jose.NewSigner(jose.SigningKey{Algorithm: jose.RS256, Key: k}, (&jose.SignerOptions{}).WithHeader("kid", "k1"))
		now := f.now()
		claims := map[string]any{"iss": f.srv.URL, "sub": sub, "aud": aud, "nonce": nonce, "email": "me@example.test",
			"preferred_username": "sso.user", "iat": now.Unix(), "exp": now.Add(5 * time.Minute).Unix()}
		raw, _ := jwt.Signed(sig).Claims(claims).Serialize()
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"access_token": "at", "token_type": "Bearer", "id_token": raw, "expires_in": 300})
	})
	return f
}

// approve simulates the user approving at the provider: it records the nonce
// for a new code and returns that code.
func (f *fakeIdP) approve(nonce string) string {
	f.mu.Lock()
	defer f.mu.Unlock()
	code := "code-" + nonce[:8]
	f.nonces[code] = nonce
	return code
}
