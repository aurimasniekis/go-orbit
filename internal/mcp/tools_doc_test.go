package mcp_test

import (
	"flag"
	"os"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/app"
	"github.com/aurimasniekis/go-orbit/internal/mcp"
)

var update = flag.Bool("update", false, "rewrite docs/reference/mcp-tools.md")

// TestToolReferenceInSync keeps the documented tool list identical to the
// served tools. Regenerate with: go test ./internal/mcp -update
func TestToolReferenceInSync(t *testing.T) {
	s, err := mcp.New(app.DescribeAPI("v1"), nil, mcp.Options{})
	if err != nil {
		t.Fatal(err)
	}
	if len(s.Tools()) < 30 {
		t.Fatalf("only %d tools", len(s.Tools()))
	}
	got := s.Markdown()
	path := "../../docs/reference/mcp-tools.md"
	if *update {
		if err := os.WriteFile(path, []byte(got), 0o644); err != nil { //nolint:gosec // repository file
			t.Fatal(err)
		}
		return
	}
	want, err := os.ReadFile(path) //nolint:gosec // repository file
	if err != nil || string(want) != got {
		t.Fatal("docs/reference/mcp-tools.md is out of date; run go test ./internal/mcp -update")
	}
}
