package acceptance_test

import (
	"net/http"
	"strings"
	"testing"
)

// TestIconNames: every stored icon is empty, a lucide name or an Iconify
// set:name; the server checks the shape only. A legacy value stays valid.
func TestIconNames(t *testing.T) {
	e := start(t)
	c := e.Admin
	good := []string{"", "flame", "lucide:flame", "tabler:plane", "simple-icons:github"}
	bad := []string{"Tabler:Plane", strings.Repeat("a", 129), "a::b", "tabler:", ":plane", "tabler:plane:x", "tabler plane"}

	var folder struct {
		ID, Icon string
		Revision int64
	}
	for i, icon := range good {
		var v struct{ ID, Icon string }
		c.MustDo(http.MethodPost, "/views", map[string]any{"name": "V" + string(rune('a'+i)), "icon": icon}, 201, &v)
		if v.Icon != icon {
			t.Fatalf("view icon %q, want %q", v.Icon, icon)
		}
		c.MustDo(http.MethodPost, "/view-folders", map[string]any{"name": "F" + string(rune('a'+i)), "icon": icon}, 201, &folder)
		if folder.Icon != icon {
			t.Fatalf("folder icon %q, want %q", folder.Icon, icon)
		}
		var k struct{ Icon string }
		c.MustDo(http.MethodPost, "/label-keys", map[string]any{"key": "k" + string(rune('a'+i)), "type": "text", "icon": icon}, 201, &k)
		if k.Icon != icon {
			t.Fatalf("label key icon %q, want %q", k.Icon, icon)
		}
		var p struct{ Icon string }
		c.MustDo(http.MethodPost, "/people", map[string]any{"handle": "bot" + string(rune('a'+i)), "url": "https://hooks.example.com/orbit", "icon": icon, "enabled": false}, 201, &p)
		if p.Icon != icon {
			t.Fatalf("person icon %q, want %q", p.Icon, icon)
		}
	}
	for _, icon := range bad {
		if r := c.Do(http.MethodPost, "/views", map[string]any{"name": "Bad", "icon": icon}); r.Status != 422 || r.Code != "validation_failed" {
			t.Fatalf("view icon %q: status %d code %q", icon, r.Status, r.Code)
		}
		if r := c.Do(http.MethodPost, "/view-folders", map[string]any{"name": "Bad", "icon": icon}); r.Status != 422 || r.Code != "validation_failed" {
			t.Fatalf("folder icon %q: status %d code %q", icon, r.Status, r.Code)
		}
		if r := c.Do(http.MethodPost, "/label-keys", map[string]any{"key": "bad", "type": "text", "icon": icon}); r.Status != 422 || r.Code != "validation_failed" {
			t.Fatalf("label key icon %q: status %d code %q", icon, r.Status, r.Code)
		}
		if r := c.Do(http.MethodPost, "/people", map[string]any{"handle": "badbot", "url": "https://hooks.example.com/orbit", "icon": icon}); r.Status != 422 || r.Code != "validation_failed" {
			t.Fatalf("person icon %q: status %d code %q", icon, r.Status, r.Code)
		}
	}

	// A folder keeps an Iconify icon across an update that leaves it alone.
	c.MustDo(http.MethodPost, "/view-folders", map[string]any{"name": "Trips", "icon": "tabler:plane"}, 201, &folder)
	c.MustDo(http.MethodPut, "/view-folders/"+folder.ID, map[string]any{"name": "Trips 2", "icon": "tabler:plane"}, 200, &folder, "If-Match", "*")
	if folder.Icon != "tabler:plane" {
		t.Fatalf("after update %q", folder.Icon)
	}
}
