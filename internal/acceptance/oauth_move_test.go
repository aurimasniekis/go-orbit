package acceptance_test

import (
	"database/sql"
	"net/http"
	"testing"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
	"github.com/aurimasniekis/go-orbit/internal/config"
	"github.com/aurimasniekis/go-orbit/internal/store/storetest/v041oauth"
)

// A public URL written with capitals or the default port: connections of
// 0.4.1 hold it as written, go-x compares its canonical form.
func TestOAuthMoveKeepsOddPublicURLs(t *testing.T) {
	for _, public := range []string{"https://Orbit.Example.COM", "https://orbit.example.com:443"} {
		t.Run(public, func(t *testing.T) {
			t.Parallel()
			path := upgradeDB(t)
			db, err := sql.Open("sqlite", "file:"+path)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := db.Exec(`UPDATE oauth_grants SET resource = ?`, public+"/api/v1/mcp"); err != nil {
				t.Fatal(err)
			}
			db.Close()
			e := apptest.StartExisting(t, v041oauth.Created.Add(time.Minute), oauthOn(nil), apptest.WithConfig(func(c *config.Config) {
				c.Database.Path = path
				c.HTTP.PublicURL = public
			}))
			works(t, e, v041oauth.PublicApp.Access, "after the upgrade")
			c := appOf(t, e, v041oauth.PublicApp)
			form := c.refreshForm(v041oauth.PublicApp.Refresh)
			form.Set("resource", public+"/api/v1/mcp")
			resp, m := c.tokenCall(form)
			if resp.StatusCode != http.StatusOK {
				t.Fatalf("refresh: %d %v", resp.StatusCode, m)
			}
			works(t, e, m["access_token"].(string), "after a refresh")
		})
	}
}
