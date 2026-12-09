package acceptance_test

import (
	"encoding/base64"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
	"github.com/aurimasniekis/go-orbit/internal/config"
)

type pushSub struct {
	ID           string `json:"id"`
	EndpointHost string `json:"endpoint_host"`
	Label        string `json:"label"`
}

func pushEnv(t *testing.T, maxAttempts int) (*apptest.Env, *fakePush) {
	fp := newFakePush(t)
	e := apptest.Start(t, loopbackFetch(), apptest.WithConfig(func(c *config.Config) {
		c.Notify.MaxAttempts = maxAttempts
		c.Push.AllowedHosts = []string{"127.0.0.1"} // the fake push service
	}))
	e.App.Svc.Notifications.Push.Client = fp.srv.Client() // trusts the fake's TLS certificate
	return e, fp
}

func listNotifications(t *testing.T, c *apptest.Client, status string) []notification {
	t.Helper()
	var p struct{ Items []notification }
	c.MustDo(http.MethodGet, "/notifications?status="+status, nil, 200, &p)
	return p.Items
}

func TestWebPushSubscribeDeliverAndExpire(t *testing.T) {
	e, fp := pushEnv(t, 8)
	c := e.Admin

	var vk struct {
		PublicKey string `json:"public_key"`
	}
	c.MustDo(http.MethodGet, "/push/vapid-key", nil, 200, &vk)
	if b, err := base64.RawURLEncoding.DecodeString(vk.PublicKey); err != nil || len(b) != 65 {
		t.Fatalf("vapid key %q", vk.PublicKey)
	}
	if r := e.NewBrowser().Do(http.MethodGet, "/push/vapid-key", nil); r.Status != 401 {
		t.Fatalf("anonymous vapid key: %d", r.Status)
	}

	keys := newBrowserKeys(t)
	endpoint := fp.srv.URL + "/push/device-1"
	var sub, again pushSub
	c.MustDo(http.MethodPost, "/push/subscriptions", keys.subscription(endpoint, "Laptop"), 201, &sub)
	c.MustDo(http.MethodPost, "/push/subscriptions", keys.subscription(endpoint, "Laptop (renamed)"), 201, &again)
	if sub.ID == "" || again.ID != sub.ID || sub.EndpointHost != "127.0.0.1" || again.Label != "Laptop (renamed)" {
		t.Fatalf("subscriptions %+v %+v", sub, again)
	}
	r := c.MustDo(http.MethodGet, "/push/subscriptions", nil, 200, nil)
	if strings.Contains(string(r.Body), "/push/device-1") || strings.Contains(string(r.Body), "p256dh") {
		t.Fatalf("subscription secrets returned: %s", r.Body)
	}
	for name, body := range map[string]map[string]any{
		"http endpoint": keys.subscription(strings.Replace(endpoint, "https://", "http://", 1), "x"),
		"bad keys":      {"endpoint": endpoint, "keys": map[string]string{"p256dh": "AAAA", "auth": "AAAA"}},
	} {
		if r := c.Do(http.MethodPost, "/push/subscriptions", body); r.Status != 422 {
			t.Fatalf("%s: %d %s", name, r.Status, r.Body)
		}
	}

	// Test push: encrypted, VAPID-signed, delivered at once.
	var tr struct {
		Sent    int            `json:"sent"`
		Results []notification `json:"results"`
	}
	c.MustDo(http.MethodPost, "/push/test", nil, 200, &tr)
	reqs := fp.requests()
	if tr.Sent != 1 || len(reqs) != 1 || tr.Results[0].Status != "sent" {
		t.Fatalf("test push %+v, %d requests", tr, len(reqs))
	}
	h := reqs[0].Header
	if h.Get("Content-Encoding") != "aes128gcm" || !strings.HasPrefix(h.Get("Authorization"), "vapid t=") ||
		!strings.HasSuffix(h.Get("Authorization"), "k="+vk.PublicKey) || h.Get("TTL") == "" || reqs[0].Path != "/push/device-1" {
		t.Fatalf("push request headers %v", h)
	}
	if p := keys.decrypt(t, reqs[0].Body); p["title"] != "Orbit test notification" || p["kind"] != "test" {
		t.Fatalf("test payload %v", p)
	}

	// A reminder: actions, item link and the badge count of open items due today or overdue.
	now := e.Clock.Now()
	it := createItem(t, c, map[string]any{"title": "Water plants", "due_at": now.Add(-time.Hour),
		"reminders": []map[string]any{{"at": now.Add(time.Minute)}}})
	createItem(t, c, map[string]any{"title": "Later", "due_at": now.Add(72 * time.Hour)})
	e.Clock.Advance(2 * time.Minute)
	runJob(t, e, "reminders.fire")
	reqs = fp.requests()
	if len(reqs) != 2 {
		t.Fatalf("%d push requests after the reminder", len(reqs))
	}
	p := keys.decrypt(t, reqs[1].Body)
	acts, _ := p["actions"].([]any)
	if p["title"] != "Water plants" || p["item_id"] != it.ID || p["url"] != "/?item="+it.ID || p["tag"] != "item:"+it.ID ||
		p["badge_count"] != float64(1) || len(acts) != 2 || !strings.HasPrefix(p["body"].(string), "Due ") {
		t.Fatalf("reminder payload %v", p)
	}
	if reqs[1].Header.Get("Urgency") != "high" {
		t.Fatalf("urgency %q", reqs[1].Header.Get("Urgency"))
	}

	// The notification's actions work through the API as the recipient.
	sent := listNotifications(t, c, "sent")
	var ntf notification
	for _, n := range sent {
		if n.Kind == "reminder" {
			ntf = n
		}
	}
	if ntf.ItemID != it.ID || !slices.Equal(ntf.Actions, []string{"done", "snooze_1h", "tomorrow"}) {
		t.Fatalf("notification %+v", ntf)
	}
	if r := e.NewMember("eve").Do(http.MethodPost, "/notifications/"+ntf.ID+"/actions/done", nil); r.Status != 404 {
		t.Fatalf("someone else's notification: %d", r.Status)
	}
	var act struct {
		Message      string     `json:"message"`
		SnoozedUntil *time.Time `json:"snoozed_until"`
	}
	c.MustDo(http.MethodPost, "/notifications/"+ntf.ID+"/actions/snooze_1h", nil, 200, &act)
	if act.SnoozedUntil == nil || !act.SnoozedUntil.Equal(e.Clock.Now().Add(time.Hour)) {
		t.Fatalf("snooze action %+v", act)
	}
	c.MustDo(http.MethodPost, "/notifications/"+ntf.ID+"/actions/done", nil, 200, &act)
	if got := getRemItem(t, c, it.ID); got.Status != "done" || got.Reminders[0].State != "fired" && got.Reminders[0].State != "cancelled" {
		t.Fatalf("after done action: %s %+v", got.Status, got.Reminders)
	}

	// Channel switched off: no web push for new reminders.
	var prefs struct {
		Telegram bool  `json:"telegram"`
		WebPush  bool  `json:"web_push"`
		Revision int64 `json:"revision"`
	}
	c.MustDo(http.MethodGet, "/notifications/preferences", nil, 200, &prefs)
	if !prefs.Telegram || !prefs.WebPush || prefs.Revision != 0 {
		t.Fatalf("default prefs %+v", prefs)
	}
	c.MustDo(http.MethodPut, "/notifications/preferences", map[string]any{"telegram": true, "web_push": false}, 200, &prefs)
	if prefs.WebPush || prefs.Revision != 1 {
		t.Fatalf("saved prefs %+v", prefs)
	}
	if r := c.Do(http.MethodPut, "/notifications/preferences", map[string]any{"telegram": true, "web_push": true}, "If-Match", `"r7"`); r.Status != 412 {
		t.Fatalf("stale prefs: %d", r.Status)
	}
	createItem(t, c, map[string]any{"title": "Silent", "reminders": []map[string]any{{"at": e.Clock.Now().Add(time.Minute)}}})
	e.Clock.Advance(2 * time.Minute)
	runJob(t, e, "reminders.fire")
	if n := len(fp.requests()); n != 2 {
		t.Fatalf("pushed with web push switched off: %d requests", n)
	}

	// 410 Gone removes the subscription.
	fp.answer(http.StatusGone)
	c.MustDo(http.MethodPost, "/push/test", nil, 200, &tr)
	if tr.Sent != 0 || tr.Results[0].Status != "dead" || !strings.Contains(tr.Results[0].LastError, "410") {
		t.Fatalf("gone %+v", tr)
	}
	var subs struct{ Items []pushSub }
	c.MustDo(http.MethodGet, "/push/subscriptions", nil, 200, &subs)
	if len(subs.Items) != 0 || !slices.Contains(e.AuditActions(), "push.subscription.expire:success") {
		t.Fatalf("subscription kept after 410: %+v", subs.Items)
	}
	if r := c.Do(http.MethodPost, "/push/test", nil); r.Status != 409 {
		t.Fatalf("test without subscriptions: %d", r.Status)
	}
}

func TestNotifyRetryBackoffAndDead(t *testing.T) {
	e, fp := pushEnv(t, 3)
	c := e.Admin // subscribing needs a browser session
	keys := newBrowserKeys(t)
	c.MustDo(http.MethodPost, "/push/subscriptions", keys.subscription(fp.srv.URL+"/push/d", "Phone"), 201, nil)
	fp.answer(500, 429, 503)

	createItem(t, c, map[string]any{"title": "Flaky", "reminders": []map[string]any{{"at": e.Clock.Now().Add(time.Minute)}}})
	e.Clock.Advance(2 * time.Minute)
	runJob(t, e, "reminders.fire")
	pending := listNotifications(t, c, "pending")
	if len(pending) != 1 || pending[0].Attempts != 1 || !strings.Contains(pending[0].LastError, "HTTP 500") {
		t.Fatalf("after first failure %+v", pending)
	}
	// Not due again before the backoff.
	runJob(t, e, "notify.deliver")
	if n := len(fp.requests()); n != 1 {
		t.Fatalf("retried before backoff: %d", n)
	}
	e.Clock.Advance(31 * time.Second)
	runJob(t, e, "notify.deliver")
	e.Clock.Advance(2 * time.Minute)
	runJob(t, e, "notify.deliver")
	dead := listNotifications(t, c, "dead")
	if len(dead) != 1 || dead[0].Attempts != 3 || !strings.Contains(dead[0].LastError, "gave up after 3 attempts") {
		t.Fatalf("dead %+v", dead)
	}
	e.Clock.Advance(time.Hour)
	runJob(t, e, "notify.deliver")
	if n := len(fp.requests()); n != 3 {
		t.Fatalf("a dead notification was retried: %d requests", n)
	}
	// Stored errors never carry the endpoint or key material.
	if n := countRows(t, e, `SELECT count(*) FROM notifications WHERE last_error LIKE '%127.0.0.1%' OR last_error LIKE '%push/d%'`); n != 0 {
		t.Fatalf("%d errors leak the endpoint", n)
	}
}
