package app

import (
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/api"
	"github.com/aurimasniekis/go-orbit/internal/auth"
)

// The auth middleware's audience check names the MCP endpoint's path.
func TestMCPPathMatchesRoute(t *testing.T) {
	if auth.MCPPath != api.Prefix+"/mcp" {
		t.Fatalf("auth.MCPPath %q, route %q", auth.MCPPath, api.Prefix+"/mcp")
	}
}
