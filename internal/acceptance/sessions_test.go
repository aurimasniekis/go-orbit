package acceptance_test

import (
	"context"
	"database/sql"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/aurimasniekis/go-x/auth/otp"

	"github.com/aurimasniekis/go-orbit/internal/app"
	"github.com/aurimasniekis/go-orbit/internal/apptest"
	"github.com/aurimasniekis/go-orbit/internal/config"
	"github.com/aurimasniekis/go-orbit/internal/store/storetest/v041"
)

type sessionView struct {
	Authenticated bool   `json:"authenticated"`
	Limit         string `json:"limit"`
	CSRFToken     string `json:"csrf_token"`
	SessionID     string `json:"session_id"`
}

func totpCode(t *testing.T, secret string, at time.Time) string {
	t.Helper()
	raw, err := otp.DecodeSecret(secret)
	if err != nil {
		t.Fatal(err)
	}
	return otp.TOTP{}.Code(raw, otp.TOTP{}.Step(at))
}

// sessionCookie returns the session cookie a response sets, as a Cookie header.
func sessionCookie(t *testing.T, r *apptest.Response) string {
	t.Helper()
	for _, c := range (&http.Response{Header: r.Header}).Cookies() {
		if c.Name == "orbit_session" && c.Value != "" && c.MaxAge > 0 {
			return c.Name + "=" + c.Value
		}
	}
	t.Fatalf("no session cookie in %q", r.Header.Values("Set-Cookie"))
	return ""
}

// noCookie fails when a response touches the browser's cookies.
func noCookie(t *testing.T, r *apptest.Response) {
	t.Helper()
	if got := r.Header.Values("Set-Cookie"); len(got) != 0 {
		t.Fatalf("Set-Cookie %q", got)
	}
}

// waitingSession enrols the administrator and signs in up to the code.
func waitingSession(t *testing.T, e *apptest.Env) (c *apptest.Client, cookie, secret string, s sessionView) {
	t.Helper()
	var enr struct{ Secret string }
	e.Admin.MustDo(http.MethodPost, "/auth/totp/enroll", nil, 200, &enr)
	noCookie(t, e.Admin.MustDo(http.MethodPost, "/auth/totp/confirm", map[string]string{"code": totpCode(t, enr.Secret, e.Clock.Now())}, 200, nil))
	e.Clock.Advance(30 * time.Second)
	c = e.NewBrowser()
	r := c.MustDo(http.MethodPost, "/auth/sign-in", map[string]string{"username": "admin", "password": apptest.AdminPassword}, 200, &s)
	c.SetCSRF(s.CSRFToken)
	return c, sessionCookie(t, r), enr.Secret, s
}

// After the code the browser has a new cookie. An answer to a request that was
// sent with the old one must not delete it.
func TestLateRequestKeepsTheNewCookie(t *testing.T) {
	e := start(t)
	c, old, secret, before := waitingSession(t, e)
	var after sessionView
	r := c.MustDo(http.MethodPost, "/auth/second-factor", map[string]string{"code": totpCode(t, secret, e.Clock.Now())}, 200, &after)
	if sessionCookie(t, r) == old || after.SessionID == before.SessionID || after.CSRFToken == before.CSRFToken || after.Limit != "" {
		t.Fatalf("not replaced: %q, then %q", before.SessionID, after.SessionID)
	}
	late := e.NewBrowser()
	late.SetCSRF(before.CSRFToken)
	for _, req := range []struct {
		method, path string
		status       int
	}{{"GET", "/session", 200}, {"GET", "/items", 401}, {"POST", "/items", 401}, {"POST", "/auth/second-factor", 401}, {"POST", "/auth/sign-out", 401}} {
		var body any
		if req.path == "/auth/second-factor" {
			body = map[string]string{"code": "000000"}
		}
		r := late.Do(req.method, req.path, body, "Cookie", old)
		if r.Status != req.status || strings.Contains(string(r.Body), `"authenticated":true`) {
			t.Fatalf("%s %s: %d %s", req.method, req.path, r.Status, r.Body)
		}
		noCookie(t, r)
	}
	c.SetCSRF(after.CSRFToken)
	c.MustDo(http.MethodPost, "/items", map[string]any{"title": "still signed in"}, 201, nil)
}

// Two tabs confirm the password at once; both, and a third that did nothing,
// go on with the cookie and CSRF token they have.
func TestTabsStaySignedInAfterReauth(t *testing.T) {
	e := start(t)
	c := e.NewBrowser()
	var s sessionView
	cookie := sessionCookie(t, c.MustDo(http.MethodPost, "/auth/sign-in", map[string]string{"username": "admin", "password": apptest.AdminPassword}, 200, &s))
	e.Clock.Advance(e.Cfg.Auth.ReauthWindow + time.Minute)
	tab := func() *apptest.Client {
		b := e.NewBrowser()
		b.SetCSRF(s.CSRFToken)
		return b
	}
	done := make(chan *apptest.Response, 2)
	for range 2 {
		b := tab()
		go func() {
			done <- b.Do(http.MethodPost, "/auth/reauth", map[string]string{"password": apptest.AdminPassword}, "Cookie", cookie)
		}()
	}
	for range 2 {
		r := <-done
		if r.Status != 200 || !strings.Contains(string(r.Body), s.CSRFToken) || !strings.Contains(string(r.Body), s.SessionID) {
			t.Fatalf("reauth: %d", r.Status)
		}
		noCookie(t, r)
	}
	tab().MustDo(http.MethodPost, "/tokens", map[string]any{"name": "x", "grants": []string{"items.read"}}, 201, nil, "Cookie", cookie)
}

// A database failure is a server error: the browser keeps its cookie and is
// signed in again once the database answers.
func TestSessionLookupFailureKeepsTheCookie(t *testing.T) {
	e := start(t)
	for _, q := range []string{`ALTER TABLE auth_sessions RENAME TO gone`, `ALTER TABLE gone RENAME TO auth_sessions`} {
		if _, err := e.App.DB.W.Exec(q); err != nil {
			t.Fatal(err)
		}
		if strings.HasSuffix(q, "gone") {
			for _, path := range []string{"/session", "/items"} {
				r := e.Admin.Do(http.MethodGet, path, nil)
				if r.Status != 500 || r.Code != "internal" {
					t.Fatalf("%s: %d %s", path, r.Status, r.Body)
				}
				noCookie(t, r)
			}
		}
	}
	e.Admin.MustDo(http.MethodGet, "/items", nil, 200, nil)
}

func TestSignOutClearsTheCookie(t *testing.T) {
	e := start(t)
	r := e.Admin.MustDo(http.MethodPost, "/auth/sign-out", nil, 204, nil)
	if got := r.Header.Get("Set-Cookie"); !strings.HasPrefix(got, "orbit_session=;") || !strings.Contains(got, "Max-Age=0") {
		t.Fatalf("Set-Cookie %q", got)
	}
}

// Browsers signed in to 0.4.1 stay signed in after the upgrade, with the same
// session ID and lifetime; the others stay out.
func TestSessionsAfterUpgradeFromV041(t *testing.T) {
	dir := t.TempDir()
	cfg := config.Defaults()
	cfg.Database.Path = filepath.Join(dir, "orbit.db")
	cfg.Storage.Path = filepath.Join(dir, "blobs")
	cfg.HTTP.ManagementListen = ""
	cfg.Auth.CookieSecure = false
	v041.Write(t, cfg.Database.Path)
	db, err := sql.Open("sqlite", "file:"+cfg.Database.Path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var owner string
	if err := db.QueryRow(`SELECT id FROM users WHERE username = ?`, v041.Username).Scan(&owner); err != nil {
		t.Fatal(err)
	}
	raw := make([]byte, 20)
	for i := range raw {
		raw[i] = byte(i)
	}
	secret := otp.EncodeSecret(raw)
	now := time.Now().UTC().Truncate(time.Millisecond)
	if _, err := db.Exec(`UPDATE users SET totp_secret = ?, totp_enabled_at = ? WHERE id = ?`, secret, now.UnixMilli(), owner); err != nil {
		t.Fatal(err)
	}
	created, expires := now.Add(-time.Hour), now.Add(11*time.Hour)
	seen := now.Add(-10 * time.Second) // recent: not touched again
	values := map[string]string{}      // session ID to cookie value, random
	for _, o := range []struct {
		id            string
		full          int
		seen, expires time.Time
		revoked       any
	}{
		{"ses_full", 1, seen, expires, nil},
		{"ses_waiting", 0, seen, expires, nil},
		{"ses_out", 1, seen, expires, now.UnixMilli()},
		{"ses_idle", 1, now.Add(-time.Hour), expires, nil},
		{"ses_expired", 1, seen, now.Add(-time.Second), nil},
	} {
		values[o.id] = newOldToken(t, o.id, "", "").raw[len("orb_12345678_"):]
		if _, err := db.Exec(`INSERT INTO sessions(id, token_hash, user_id, method, second_factor_ok, csrf_token, created_at, auth_at, last_seen_at,
			absolute_expires, revoked_at) VALUES (?, ?, ?, 'password', ?, 'old', ?, ?, ?, ?, ?)`, o.id, hexSHA256(values[o.id]), owner, o.full,
			created.UnixMilli(), created.UnixMilli(), o.seen.UnixMilli(), o.expires.UnixMilli(), o.revoked); err != nil {
			t.Fatal(err)
		}
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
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
	e := &apptest.Env{T: t, App: a, Server: srv, Cfg: cfg}

	cookie := func(id string) string { return "orbit_session=" + values[id] }
	view := func(id string) (s sessionView) {
		t.Helper()
		noCookie(t, e.NewBrowser().MustDo(http.MethodGet, "/session", nil, 200, &s, "Cookie", cookie(id)))
		return s
	}
	for _, id := range []string{"ses_out", "ses_idle", "ses_expired"} {
		if view(id).Authenticated {
			t.Errorf("%s is signed in", id)
		}
	}
	full := view("ses_full")
	if !full.Authenticated || full.SessionID != "ses_full" || full.Limit != "" || full.CSRFToken == "old" {
		t.Fatalf("full session: %+v", full)
	}
	var list struct {
		Items []struct {
			ID         string    `json:"id"`
			CreatedAt  time.Time `json:"created_at"`
			LastSeenAt time.Time `json:"last_seen_at"`
			ExpiresAt  time.Time `json:"expires_at"`
			Current    bool      `json:"current"`
		} `json:"items"`
	}
	e.NewBrowser().MustDo(http.MethodGet, "/auth/sessions", nil, 200, &list, "Cookie", cookie("ses_full"))
	if len(list.Items) != 2 {
		t.Fatalf("listed %+v", list.Items)
	}
	for _, s := range list.Items {
		if !s.CreatedAt.Equal(created) || !s.LastSeenAt.Equal(seen) || !s.ExpiresAt.Equal(expires) || s.Current != (s.ID == "ses_full") {
			t.Errorf("times changed: %+v", s)
		}
	}

	// A tab that was open sends its old CSRF token once, then fetches the new.
	tab := e.NewBrowser()
	tab.SetCSRF("old")
	if r := tab.Do(http.MethodPost, "/items", map[string]any{"title": "x"}, "Cookie", cookie("ses_full")); r.Code != "csrf_invalid" {
		t.Fatalf("old CSRF token: %d %s", r.Status, r.Body)
	}
	tab.SetCSRF(full.CSRFToken)
	var item struct{ ID string }
	tab.MustDo(http.MethodPost, "/items", map[string]any{"title": "x"}, 201, &item, "Cookie", cookie("ses_full"))

	// Upload links made in the session before the upgrade.
	link := func(n string) string {
		raw := "orb_up_" + strings.Repeat(n, 43)
		if _, err := a.DB.W.Exec(`INSERT INTO upload_links(id, token_hash, user_id, auth_method, session_id, item_id, max_bytes, expires_at, created_at)
			VALUES (?, ?, ?, 'password', 'ses_full', ?, 100, ?, ?)`, "upl_"+n, hexSHA256(raw), owner, item.ID,
			now.Add(time.Hour).UnixMilli(), now.UnixMilli()); err != nil {
			t.Fatal(err)
		}
		return cfg.HTTP.PublicURL + "/api/v1/uploads/" + raw + "/a.txt"
	}
	first, second := link("a"), link("b")
	if st, _, body := putLink(t, first, []byte("hello"), false); st != 201 {
		t.Fatalf("old upload link: %d %s", st, body)
	}

	// The waiting session finishes with a code and gets a new cookie.
	waiting := view("ses_waiting")
	if waiting.SessionID != "ses_waiting" || waiting.Limit != "second_factor_required" {
		t.Fatalf("waiting session: %+v", waiting)
	}
	b := e.NewBrowser()
	b.SetCSRF(waiting.CSRFToken)
	var finished sessionView
	r := b.MustDo(http.MethodPost, "/auth/second-factor", map[string]string{"code": totpCode(t, secret, time.Now())}, 200, &finished, "Cookie", cookie("ses_waiting"))
	if finished.Limit != "" || finished.SessionID == "ses_waiting" || view("ses_waiting").Authenticated {
		t.Fatalf("finished: %+v", finished)
	}
	e.NewBrowser().MustDo(http.MethodGet, "/items", nil, 200, nil, "Cookie", sessionCookie(t, r))

	tab.MustDo(http.MethodPost, "/auth/sign-out", nil, 204, nil, "Cookie", cookie("ses_full"))
	if st, _, body := putLink(t, second, []byte("hello"), false); st != 403 || !strings.Contains(body, "upload_link_revoked") {
		t.Fatalf("link of an ended session: %d %s", st, body)
	}
}
