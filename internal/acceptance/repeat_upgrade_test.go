package acceptance_test

import (
	"net/http"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
	"github.com/aurimasniekis/go-orbit/internal/config"
	"github.com/aurimasniekis/go-orbit/internal/store/storetest/v050"
)

// TestUpgradeKeepsNotesAndRepeats: a 0.5.0 database keeps its notes, repeating
// items and shared files, and the series go on after the upgrade: finish, undo, and the purge of a file with its last
// item.
func TestUpgradeKeepsNotesAndRepeats(t *testing.T) {
	e := apptest.StartExisting(t, v050.Created, apptest.WithConfig(func(c *config.Config) {
		v050.Write(t, c.Database.Path, c.Storage.Path)
	}))
	const password = "a new long password"
	if err := e.App.Auth.SetPassword(sysCtx(t), v050.UserID, password); err != nil {
		t.Fatal(err)
	}
	c := e.SignIn(v050.Username, password)
	e.Admin = c

	for id, want := range map[string]struct{ kind, status string }{
		v050.Note: {"note", "open"}, v050.Archived: {"note", "archived"}, v050.OneOff: {"task", "open"},
	} {
		if it := getRep(t, c, id); it.Kind != want.kind || it.Status != want.status || it.Repeat != nil || it.NextItemID != nil || it.PreviousItemID != nil {
			t.Errorf("%s: %+v", id, it)
		}
	}
	for _, s := range []struct {
		series             []string
		ended, unit, basis string
		files              int
	}{
		{v050.Meter, "done", "month", "schedule", 2},
		{v050.Bins, "archived", "week", "schedule", 0},
		{v050.Filter, "done", "month", "completion_date", 0},
	} {
		for i, id := range s.series {
			it := getRep(t, c, id)
			status, revision := s.ended, int64(2)
			last := i == len(s.series)-1
			if last {
				status, revision = "open", 1
			}
			if it.Kind != "task" || it.Status != status || it.Revision != revision || it.Repeat["unit"] != s.unit || it.Repeat["basis"] != s.basis ||
				len(it.Attachments) != s.files {
				t.Errorf("%s: %+v", id, it)
			}
			if (it.PreviousItemID == nil) != (i == 0) || (i > 0 && *it.PreviousItemID != s.series[i-1]) {
				t.Errorf("%s: previous %v", id, it.PreviousItemID)
			}
			if (it.NextItemID == nil) != last || (!last && *it.NextItemID != s.series[i+1]) {
				t.Errorf("%s: next %v", id, it.NextItemID)
			}
		}
	}
	files := func(id string) {
		t.Helper()
		for _, a := range getRep(t, c, id).Attachments {
			want := map[string]string{"manual.txt": "manual", "form.txt": "form", "meter.png": "picture"}[a.Filename]
			if resp, b := fetch(t, c, a.URL); resp.StatusCode != 200 || string(b) != want {
				t.Errorf("%s of %s: %d %q", a.Filename, id, resp.StatusCode, b)
			}
			if a.ThumbURL != nil {
				if resp, b := fetch(t, c, *a.ThumbURL); resp.StatusCode != 200 || string(b) != "thumbnail" {
					t.Errorf("thumbnail of %s: %d %q", id, resp.StatusCode, b)
				}
			}
		}
	}
	for _, id := range append([]string{v050.Note}, v050.Meter...) {
		files(id)
	}

	// The next item from before the upgrade is still untouched: undo takes it
	// back, and finishing makes a new one.
	filter := v050.Filter
	if back := step(t, c, filter[0], "reopen"); back.Status != "open" || back.Repeat == nil || back.NextItemID != nil {
		t.Fatalf("reopened %+v", back)
	}
	c.MustDo(http.MethodGet, "/items/"+filter[1], nil, 404, nil)
	finishRep(t, c, filter[0])

	meter := v050.Meter
	next := finishRep(t, c, meter[2])
	if len(next.Attachments) != 2 || len(next.Reminders) != 1 {
		t.Fatalf("next %+v", next)
	}
	for _, id := range meter {
		purgeItem(t, e, id)
		files(next.ID)
		if n := blobCount(t, e); n != len(v050.Files) {
			t.Fatalf("%d files while an item still uses them", n)
		}
	}
	purgeItem(t, e, next.ID)
	if n := blobCount(t, e); n != 1 { // the note's
		t.Fatalf("%d files after the last item of the series", n)
	}
	files(v050.Note)
}
