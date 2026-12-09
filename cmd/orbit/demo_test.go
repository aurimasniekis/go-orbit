package main

import (
	"bytes"
	"context"
	"image/jpeg"
	"io"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
)

func demoCounts(t *testing.T, e *apptest.Env) map[string]int {
	t.Helper()
	out := map[string]int{}
	for name, q := range map[string]string{
		"items":       `SELECT count(*) FROM items`,
		"attachments": `SELECT count(*) FROM attachments`,
		"views":       `SELECT count(*) FROM views WHERE NOT system`,
		"label_keys":  `SELECT count(*) FROM label_keys`,
		"deliveries":  `SELECT count(*) FROM webhook_deliveries`,
		"rules":       `SELECT count(*) FROM pulse_rules WHERE NOT enabled`,
		"pulse_log":   `SELECT count(*) FROM pulse_event_log`,
		"reminders":   `SELECT count(*) FROM reminders`,
		"users":       `SELECT count(*) FROM users`,
		"personas":    `SELECT count(*) FROM people WHERE kind = 'webhook' AND NOT webhook_enabled`,
		"queued":      `SELECT count(*) FROM webhook_deliveries WHERE status IN ('pending', 'sending')`,
	} {
		var n int
		if err := e.App.DB.R.QueryRow(q).Scan(&n); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		out[name] = n
	}
	return out
}

// TestDemoSeed: the demo data covers every view and source, the pictures are
// real JPEGs of varied shapes, nothing is queued for sending, and seeding
// again (finished or interrupted) adds nothing.
func TestDemoSeed(t *testing.T) {
	e := apptest.Start(t)
	ctx := context.Background()
	if err := seedDemo(ctx, e.App, "admin"); err != nil {
		t.Fatal(err)
	}
	got := demoCounts(t, e)
	for name, want := range map[string]int{"views": 5, "deliveries": 2, "rules": 2, "pulse_log": 4, "users": 2, "personas": 1, "queued": 0} {
		if got[name] != want {
			t.Errorf("%s = %d, want %d", name, got[name], want)
		}
	}
	if got["items"] < 55 || got["attachments"] < 12 || got["label_keys"] < 8 || got["reminders"] < 3 {
		t.Errorf("counts %v", got)
	}

	c := e.Admin
	var vl struct {
		Items []struct{ Slug, Layout string }
	}
	c.MustDo(http.MethodGet, "/views", nil, 200, &vl)
	var slugs []string
	for _, v := range vl.Items {
		slugs = append(slugs, v.Slug+":"+v.Layout)
	}
	if !slices.Equal(slugs, []string{"inbox:list", "today:list", "upcoming:list", "anytime:list", "groceries:aisle", "tokyo-trip:timeline",
		"moodboard:gallery", "priorities:board", "everything:table"}) {
		t.Fatalf("views %v", slugs)
	}
	type it struct {
		Title       string
		Source      string
		Place       *struct{ Name string }
		Attachments []struct {
			Kind     string
			MimeType string `json:"mime_type"`
			URL      string
			Meta     map[string]any
		}
	}
	list := func(view string) []it {
		var p struct{ Items []it }
		c.MustDo(http.MethodGet, "/items?view="+view+"&limit=200", nil, 200, &p)
		return p.Items
	}
	sources := map[string]int{}
	for _, x := range list("inbox") {
		sources[x.Source]++
	}
	if sources["mcp"] < 3 || sources["telegram"] != 1 || sources["pulse"] != 1 || sources["user"] != 0 {
		t.Fatalf("inbox sources %v", sources)
	}
	for view, min := range map[string]int{"today": 6, "upcoming": 10, "anytime": 10, "groceries": 12, "tokyo-trip": 10, "priorities": 15} {
		if n := len(list(view)); n < min {
			t.Errorf("%s has %d items, want at least %d", view, n, min)
		}
	}
	placed := 0
	for _, x := range list("tokyo-trip") {
		if x.Place != nil {
			placed++
		}
	}
	if placed < 9 {
		t.Errorf("%d trip items with a place", placed)
	}
	ratios := map[float64]bool{}
	audio := false
	for _, x := range list("moodboard") {
		for _, a := range x.Attachments {
			switch a.Kind {
			case "image":
				resp, body := fetch(t, c, a.URL)
				img, err := jpeg.Decode(bytes.NewReader(body))
				if err != nil || resp.StatusCode != 200 {
					t.Fatalf("%s: %v", x.Title, err)
				}
				b := img.Bounds()
				ratios[float64(b.Dx())/float64(b.Dy())] = true
			case "audio":
				w, _ := a.Meta["waveform"].([]any)
				audio = a.Meta["duration_sec"] == float64(6) && len(w) == 64
			}
		}
	}
	if len(ratios) < 8 || !audio {
		t.Fatalf("moodboard: %d aspect ratios, audio with meta %v", len(ratios), audio)
	}

	// Again: nothing new. Without the marker (an interrupted seed), still nothing.
	if err := seedDemo(ctx, e.App, "admin"); err != nil {
		t.Fatal(err)
	}
	if _, err := e.App.DB.W.Exec(`DELETE FROM settings WHERE key = ?`, demoSeedKey); err != nil {
		t.Fatal(err)
	}
	if err := seedDemo(ctx, e.App, "admin"); err != nil {
		t.Fatal(err)
	}
	if again := demoCounts(t, e); !mapsEqual(again, got) {
		t.Fatalf("reseeding changed counts:\n%v\n%v", got, again)
	}
}

func mapsEqual(a, b map[string]int) bool {
	if len(a) != len(b) {
		return false
	}
	for k, v := range a {
		if b[k] != v {
			return false
		}
	}
	return true
}

func fetch(t *testing.T, c *apptest.Client, path string) (*http.Response, []byte) {
	t.Helper()
	resp := c.Raw(http.MethodGet, strings.TrimPrefix(path, "/api/v1"), nil)
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return resp, b
}
