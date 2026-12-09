package app

import (
	"flag"
	"os"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/events"
)

var updateCatalog = flag.Bool("update", false, "rewrite docs/contracts/events.md")

// TestEventCatalogInSync keeps docs/contracts/events.md identical to the
// registered event kinds (all packages are linked into this test binary).
// Regenerate with: go test ./internal/app -run Catalog -update
func TestEventCatalogInSync(t *testing.T) {
	got := events.CatalogMarkdown()
	if len(events.Catalog()) < 10 {
		t.Fatalf("only %d event kinds registered", len(events.Catalog()))
	}
	path := "../../docs/contracts/events.md"
	if *updateCatalog {
		if err := os.WriteFile(path, []byte(got), 0o644); err != nil { //nolint:gosec // repository file
			t.Fatal(err)
		}
		return
	}
	want, err := os.ReadFile(path) //nolint:gosec // repository file
	if err != nil || string(want) != got {
		t.Fatal("docs/contracts/events.md is out of date; run go test ./internal/app -run Catalog -update")
	}
}
