package migrations_test

import (
	"context"
	"io/fs"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/query"
	"github.com/aurimasniekis/go-orbit/internal/store"
	"github.com/aurimasniekis/go-orbit/migrations"
)

const (
	seededToday   = `status != "done" && status != "archived" && (due_at < today() + days(1) || start_at < today() + days(1))`
	seededAnytime = `due_at == nil && start_at == nil && triaged_at != nil && status != "done" && status != "archived"`
	kindToday     = `status != "done" && status != "archived" && ((kind == "task" && (due_at < today() + days(1) || start_at < today() + days(1))) || (kind == "note" && ((due_at >= today() && due_at < today() + days(1)) || (start_at >= today() && start_at < today() + days(1)))))`
	kindAnytime   = `due_at == nil && start_at == nil && triaged_at != nil && status != "done" && status != "archived" && kind == "task"`
)

// TestItemKindMigration upgrades a database from just before item kinds:
// every item becomes a task, the built-in views list what they listed, and
// Today and Anytime get the new filter only while nobody has edited them.
func TestItemKindMigration(t *testing.T) {
	names, err := fs.Glob(migrations.Main(), "*_add_item_kind_up.sql")
	if err != nil || len(names) != 1 {
		t.Fatalf("item kind migration: %v %v", names, err)
	}
	const customToday = seededToday + ` && title != "x"`
	const customAnytime = `triaged_at != nil && status == "open"`
	for _, tc := range []struct {
		name                   string
		today, anytime         string // edited before the upgrade; "" keeps the seed
		wantToday, wantAnytime string
	}{
		{name: "seeded", wantToday: kindToday, wantAnytime: kindAnytime},
		{name: "custom Today", today: customToday, wantToday: customToday, wantAnytime: kindAnytime},
		{name: "custom Anytime", anytime: customAnytime, wantToday: kindToday, wantAnytime: customAnytime},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			path := filepath.Join(t.TempDir(), "orbit.db")
			db, err := store.Open(ctx, store.Options{Path: path, Migrations: upTo(t, names[0][:17])})
			if err != nil {
				t.Fatal(err)
			}
			now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
			exec := func(q string, args ...any) {
				t.Helper()
				if _, err := db.W.ExecContext(ctx, q, args...); err != nil {
					t.Fatalf("%s: %v", q, err)
				}
			}
			exec(`INSERT INTO users (id, username, role, created_at, updated_at) VALUES ('usr_ann', 'ann', 'admin', 1, 1)`)
			day := 24 * time.Hour
			for _, it := range []struct {
				id, status string
				due, start any
				triaged    any
			}{
				{id: "itm_inbox", status: "open"},
				{id: "itm_anytime", status: "open", triaged: 1},
				{id: "itm_overdue", status: "in_progress", due: now.Add(-3 * day).UnixMilli(), triaged: 1},
				{id: "itm_today", status: "open", start: now.UnixMilli(), triaged: 1},
				{id: "itm_later", status: "open", due: now.Add(3 * day).UnixMilli(), triaged: 1},
				{id: "itm_done", status: "done", due: now.UnixMilli(), triaged: 1},
				{id: "itm_archived", status: "archived", triaged: 1},
			} {
				exec(`INSERT INTO items (id, owner_id, title, status, source, due_at, start_at, triaged_at, created_at, updated_at)
					VALUES (?, 'usr_ann', ?, ?, 'user', ?, ?, ?, 1, 1)`, it.id, it.id, it.status, it.due, it.start, it.triaged)
			}
			for slug, filter := range map[string]string{"today": tc.today, "anytime": tc.anytime} {
				if filter != "" {
					exec(`UPDATE views SET filter = ? WHERE slug = ? AND system = 1`, filter, slug)
				}
			}
			before := systemViews(t, db, now)
			db.Close()

			db, err = store.Open(ctx, store.Options{Path: path, Migrations: migrations.Main()})
			if err != nil {
				t.Fatal(err)
			}
			defer db.Close()
			after := systemViews(t, db, now)
			for _, slug := range []string{"inbox", "today", "upcoming", "anytime"} {
				if before[slug].items != after[slug].items || after[slug].items == "" {
					t.Errorf("%s listed %q, now %q", slug, before[slug].items, after[slug].items)
				}
			}
			for slug, want := range map[string]string{"today": tc.wantToday, "anytime": tc.wantAnytime,
				"inbox": before["inbox"].filter, "upcoming": before["upcoming"].filter} {
				if got := after[slug].filter; got != want {
					t.Errorf("%s filter:\n got %s\nwant %s", slug, got, want)
				}
				changed := after[slug].filter != before[slug].filter
				if bumped := after[slug].revision != before[slug].revision; bumped != changed {
					t.Errorf("%s: filter changed %v, revision changed %v", slug, changed, bumped)
				}
			}
			var items, tasks int
			if err := db.R.QueryRowContext(ctx, `SELECT count(*), count(*) FILTER (WHERE kind = 'task') FROM items`).Scan(&items, &tasks); err != nil ||
				items != 7 || tasks != 7 {
				t.Fatalf("kinds after the upgrade: %d of %d are tasks, %v", tasks, items, err)
			}
			if _, err := db.W.ExecContext(ctx, `UPDATE items SET kind = 'idea' WHERE id = 'itm_inbox'`); err == nil {
				t.Fatal("an unknown kind was accepted")
			}
		})
	}
}

type systemView struct {
	filter, items string
	revision      int64
}

// systemViews reads each built-in view and the items its filter matches.
func systemViews(t *testing.T, db *store.DB, now time.Time) map[string]systemView {
	t.Helper()
	ctx := context.Background()
	out := map[string]systemView{}
	for _, slug := range []string{"inbox", "today", "upcoming", "anytime"} {
		var v systemView
		if err := db.R.QueryRowContext(ctx, `SELECT filter, revision FROM views WHERE slug = ? AND system = 1`, slug).Scan(&v.filter, &v.revision); err != nil {
			t.Fatal(err)
		}
		w, err := query.Compile(v.filter, query.Env{Now: now, Loc: time.UTC, UserID: "usr_ann"})
		if err != nil {
			t.Fatalf("%s: %v", slug, err)
		}
		rows, err := db.R.QueryContext(ctx, `SELECT i.id FROM items i WHERE `+w.SQL+` ORDER BY i.id`, w.Args...)
		if err != nil {
			t.Fatalf("%s: %v", slug, err)
		}
		var ids []string
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err != nil {
				t.Fatal(err)
			}
			ids = append(ids, id)
		}
		if err := rows.Err(); err != nil {
			t.Fatal(err)
		}
		rows.Close()
		v.items = strings.Join(ids, " ")
		out[slug] = v
	}
	return out
}
