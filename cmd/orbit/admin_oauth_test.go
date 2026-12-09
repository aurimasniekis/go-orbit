package main

import (
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// TestAdminOAuthClient manages a static OAuth client from the command line;
// the secret is printed once, on standard output only.
func TestAdminOAuthClient(t *testing.T) {
	dir := t.TempDir()
	t.Chdir(dir)
	t.Setenv("ORBIT_DATABASE_PATH", filepath.Join(dir, "orbit.db"))
	out, errs, code := runCLI(t, "admin", "oauth-client", "create", "--name", "Assistant", "--redirect-uri", "https://app.example.com/cb",
		"--redirect-uri", "http://127.0.0.1/cb", "--scopes", "items.read", "--confidential")
	m := regexp.MustCompile(`(?m)^client_id=(ocl_\w+)\nclient_secret=(orb_cs_[\w-]{43})\n$`).FindStringSubmatch(out)
	if code != 0 || m == nil || !strings.Contains(errs, "shown only once") || strings.Contains(errs, m[2]) {
		t.Fatalf("create: %d out=%q err=%q", code, out, errs)
	}
	id := m[1]
	out, _, code = runCLI(t, "admin", "oauth-client", "list")
	if code != 0 || !strings.Contains(out, id) || !strings.Contains(out, "client_secret_basic") || strings.Contains(out, m[2]) {
		t.Fatalf("list: %d %q", code, out)
	}
	if out, errs, code := runCLI(t, "admin", "oauth-client", "update", "--id", id, "--scopes", "items.read,items.write", "--name", "Renamed"); code != 0 || !strings.Contains(out, "revision 2") {
		t.Fatalf("update: %d %q %q", code, out, errs)
	}
	if _, errs, code := runCLI(t, "admin", "oauth-client", "update", "--id", id, "--scopes", "users.manage"); code == 0 || !strings.Contains(errs, "users.manage") {
		t.Fatalf("update with users.manage: %d %q", code, errs)
	}
	if _, _, code := runCLI(t, "admin", "oauth-client", "update", "--id", id, "--auth-method", "none"); code == 0 {
		t.Fatal("auth method changed")
	}
	out, _, code = runCLI(t, "admin", "oauth-client", "rotate-secret", "--id", id)
	if code != 0 || !strings.HasPrefix(out, "client_secret=orb_cs_") || strings.Contains(out, m[2]) {
		t.Fatalf("rotate: %d %q", code, out)
	}
	if _, errs, code := runCLI(t, "admin", "oauth-client", "create", "--name", "Bad", "--redirect-uri", "http://app.example.com/cb"); code == 0 || !strings.Contains(errs, "plain http") {
		t.Fatalf("plain http redirect accepted: %q", errs)
	}
	if out, _, code := runCLI(t, "admin", "oauth-client", "delete", "--id", id); code != 0 || !strings.Contains(out, "deleted") {
		t.Fatalf("delete: %d %q", code, out)
	}
	if _, _, code := runCLI(t, "admin", "oauth-client", "rotate-secret"); code == 0 {
		t.Fatal("rotate without --id")
	}
}
