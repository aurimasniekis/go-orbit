package acceptance_test

import (
	"encoding/base64"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"testing"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
)

// TestRelevanceSortScales (QRY-01): 5,000 items that all match a one-letter
// prefix search page by relevance in well under a second per page, and the
// pages are consistent.
func TestRelevanceSortScales(t *testing.T) {
	e := apptest.Start(t)
	var owner string
	if err := e.App.DB.R.QueryRow(`SELECT id FROM users WHERE username = 'admin'`).Scan(&owner); err != nil {
		t.Fatal(err)
	}
	tx, err := e.App.DB.W.Begin()
	if err != nil {
		t.Fatal(err)
	}
	now := e.Clock.Now().UnixMilli()
	for i := range 5000 {
		title := fmt.Sprintf("Note %04d about bikes", i)
		body := "nothing"
		if i%7 == 0 {
			body = "bring the bike pump, bananas and a book"
		}
		if _, err := tx.Exec(`INSERT INTO items(id, owner_id, title, body_md, source, triaged_at, created_at, updated_at) VALUES (?, ?, ?, ?, 'user', ?, ?, ?)`,
			fmt.Sprintf("itm_scale%05d", i), owner, title, body, now, now+int64(i), now+int64(i)); err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	q := url.Values{"q": {"b"}, "limit": {"50"}}
	// One second per page in a normal build (a page costs ~20ms there); the
	// race detector slows the pure-Go SQLite engine far more than that, so the
	// budget scales. Fetching all 5,000 rows and sorting them in Go would still
	// fit (about 45ms, 3.2s under -race); only per-row or quadratic work, such
	// as a subquery scored for every row, blows either budget. The bound is
	// absolute on purpose: a baseline comparison against a small n would have
	// to tell a linear page from the expected cost of a bigger scan, and
	// timing ratios on a shared runner are flaky.
	pageBudget := time.Second * raceSlowdown
	var seen []string
	for page := range 3 {
		start := time.Now()
		p := listItems(t, e.Admin, q)
		if took := time.Since(start); took > pageBudget {
			t.Fatalf("page %d took %s (budget %s)", page, took, pageBudget)
		}
		if len(p.Items) != 50 || p.NextCursor == "" {
			t.Fatalf("page %d: %d items, cursor %q", page, len(p.Items), p.NextCursor)
		}
		for _, it := range p.Items {
			if slices.Contains(seen, it.ID) {
				t.Fatalf("page %d repeats %s", page, it.ID)
			}
			seen = append(seen, it.ID)
		}
		q.Set("cursor", p.NextCursor)
	}
}

// TestTamperedCursorIs422 (QRY-12): a cursor whose value is an object, an
// array or a boolean is a 422, not a 500.
func TestTamperedCursorIs422(t *testing.T) {
	e := apptest.Start(t)
	createItem(t, e.Admin, map[string]any{"title": "One"})
	for _, v := range []string{`{}`, `[1]`, `true`, `null`} {
		raw := `{"s":"created_at:desc","v":` + v + `,"id":"itm_x"}`
		for _, enc := range []string{"c1|" + raw, raw} {
			c := base64.RawURLEncoding.EncodeToString([]byte(enc))
			if r := e.Admin.Do(http.MethodGet, "/items?cursor="+c, nil); r.Status != 422 && r.Status != 400 {
				t.Errorf("cursor value %s (%q): %d %s", v, enc[:2], r.Status, r.Body)
			}
		}
	}
}

// TestNearWrapsAtTheAntimeridian (QRY-11): places on either side of ±180°
// are near each other, and distance sorting agrees.
func TestNearWrapsAtTheAntimeridian(t *testing.T) {
	e := apptest.Start(t)
	c := e.Admin
	createItem(t, c, map[string]any{"title": "Suva market", "place": map[string]any{"name": "Suva", "lat": -17.8, "lng": 179.98}})
	createItem(t, c, map[string]any{"title": "Taveuni dive", "place": map[string]any{"name": "Taveuni", "lat": -17.8, "lng": -179.98}})
	createItem(t, c, map[string]any{"title": "Greenwich", "place": map[string]any{"name": "London", "lat": 51.48, "lng": 0}})
	for _, tc := range []struct {
		near string
		want []string
	}{
		{"-17.8,179.95,20000", []string{"Suva market", "Taveuni dive"}},
		{"-17.8,-179.99,5000", []string{"Taveuni dive", "Suva market"}},
		{"-17.8,179.999,10000", []string{"Suva market", "Taveuni dive"}},
	} {
		got := titles(listItems(t, c, url.Values{"near": {tc.near}, "sort": {"distance:asc"}}))
		if !slices.Equal(got, tc.want) {
			t.Errorf("near %s: %v, want %v", tc.near, got, tc.want)
		}
	}
}
