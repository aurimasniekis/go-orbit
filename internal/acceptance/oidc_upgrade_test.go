package acceptance_test

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/aurimasniekis/go-x/auth/oidc/oidctest"

	"github.com/aurimasniekis/go-orbit/internal/app"
	"github.com/aurimasniekis/go-orbit/internal/config"
	"github.com/aurimasniekis/go-orbit/internal/store/storetest/v041"
)

// An identity linked by Orbit 0.4.1 signs in after the upgrade where single
// sign-on is the only way in: password sign-in and provisioning are off.
func TestOIDCSignInAfterUpgradeFromV041(t *testing.T) {
	for _, alg := range []string{"RS256", "ES256"} {
		t.Run(alg, func(t *testing.T) {
			idp := oidctest.New(t, oidctest.WithClient("orbit", "s3cret"))
			idp.SetSigningAlg(alg)
			dir := t.TempDir()
			cfg := config.Defaults()
			cfg.Database.Path = filepath.Join(dir, "orbit.db")
			cfg.Storage.Path = filepath.Join(dir, "blobs")
			cfg.HTTP.ManagementListen = ""
			cfg.Auth.CookieSecure = false
			cfg.Auth.PasswordLogin = false
			cfg.Auth.OIDC = config.OIDC{Enabled: true, Issuer: idp.Issuer(), ClientID: idp.ClientID(),
				ClientSecret: idp.ClientSecret(), Scopes: []string{"openid", "profile", "email"}}
			v041.Write(t, cfg.Database.Path)
			// Only the test provider's address differs from what 0.4.1 stored.
			db, err := sql.Open("sqlite", "file:"+cfg.Database.Path)
			if err != nil {
				t.Fatal(err)
			}
			defer db.Close()
			res, err := db.Exec(`UPDATE oidc_links SET issuer = ? WHERE issuer = ? AND subject = ?`, idp.Issuer(), v041.Issuer, v041.Subject)
			if err != nil {
				t.Fatal(err)
			}
			if n, err := res.RowsAffected(); err != nil || n != 1 {
				t.Fatalf("fixture links: %d %v", n, err)
			}

			srv := httptest.NewUnstartedServer(nil)
			cfg.HTTP.PublicURL = "http://" + srv.Listener.Addr().String()
			a, err := app.New(context.Background(), cfg, app.Options{Version: "test"})
			if err != nil {
				t.Fatal(err)
			}
			srv.Config.Handler = a.Handler()
			srv.Start()
			t.Cleanup(func() { srv.Close(); a.Close() })

			jar, err := cookiejar.New(nil)
			if err != nil {
				t.Fatal(err)
			}
			browser := &http.Client{Jar: jar, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
			get := func(u string) *http.Response {
				r, err := browser.Get(u)
				if err != nil {
					t.Fatal(err)
				}
				t.Cleanup(func() { r.Body.Close() })
				return r
			}
			start := get(cfg.HTTP.PublicURL + "/api/v1/auth/oidc/start")
			back := idp.Authorize(t.Context(), start.Header.Get("Location"))
			if loc := get(back.String()).Header.Get("Location"); loc != "/" {
				t.Fatalf("sign-in: %s", loc)
			}
			var s struct {
				Authenticated bool `json:"authenticated"`
				User          struct {
					Username string `json:"username"`
				} `json:"user"`
			}
			if err := json.NewDecoder(get(cfg.HTTP.PublicURL + "/api/v1/session").Body).Decode(&s); err != nil {
				t.Fatal(err)
			}
			if !s.Authenticated || s.User.Username != v041.Username {
				t.Fatalf("signed in as %+v", s)
			}
		})
	}
}
