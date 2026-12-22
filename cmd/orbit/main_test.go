package main

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// runMainEnv makes the test binary behave as orbit, for tests that need a
// second process.
const runMainEnv = "ORBIT_TEST_RUN_MAIN"

func TestMain(m *testing.M) {
	if os.Getenv(runMainEnv) == "1" {
		os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
	}
	os.Exit(m.Run())
}

func runCLI(t *testing.T, args ...string) (string, string, int) {
	t.Helper()
	var out, errb bytes.Buffer
	code := run(args, &out, &errb)
	return out.String(), errb.String(), code
}

// TestBootstrapAndTokenWithoutUI covers the first-token bootstrap path: create
// the first administrator and print a root token once, without the web UI.
func TestBootstrapAndTokenWithoutUI(t *testing.T) {
	dir := t.TempDir()
	t.Chdir(dir)
	t.Setenv("ORBIT_DATABASE_PATH", filepath.Join(dir, "orbit.db"))
	t.Setenv("ORBIT_ADMIN_PASSWORD", "bootstrap password 1")
	if out, errs, code := runCLI(t, "admin", "bootstrap", "--username", "owner"); code != 0 || !strings.Contains(out, "created administrator owner") {
		t.Fatalf("bootstrap: %d %s %s", code, out, errs)
	}
	if _, errs, code := runCLI(t, "admin", "bootstrap", "--username", "again"); code == 0 || !strings.Contains(errs, "users already exist") {
		t.Fatalf("second bootstrap allowed: %d %s", code, errs)
	}
	out, errs, code := runCLI(t, "admin", "token", "create", "--username", "owner", "--name", "terraform", "--root")
	if code != 0 || !strings.HasPrefix(out, "orb_") || !strings.Contains(errs, "shown only once") || strings.Contains(errs, strings.TrimSpace(out)) {
		t.Fatalf("token create: %d out=%q err=%q", code, out, errs)
	}
	if _, errs, code := runCLI(t, "admin", "token", "create", "--username", "owner", "--name", "x", "--grants", "nope.perm"); code == 0 {
		t.Fatalf("invalid grant accepted: %s", errs)
	}
}

func TestConfigCheckReportsAllProblems(t *testing.T) {
	t.Chdir(t.TempDir())
	t.Setenv("ORBIT_LOG_LEVEL", "loud")
	t.Setenv("ORBIT_HTTP_READ_TIMEOUT", "soon")
	_, errs, code := runCLI(t, "config", "check")
	if code != 78 || !strings.Contains(errs, "log.level") || !strings.Contains(errs, "ORBIT_HTTP_READ_TIMEOUT") {
		t.Fatalf("%d %s", code, errs)
	}
}
