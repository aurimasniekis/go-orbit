package main

import (
	"database/sql"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

func execSQL(t *testing.T, db string, stmts ...string) {
	t.Helper()
	c, err := sql.Open("sqlite", "file:"+db)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	for _, q := range stmts {
		if _, err := c.ExecContext(t.Context(), q); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
}

func verifyOK(t *testing.T, args ...string) (entries, head string) {
	t.Helper()
	out, errs, code := runCLI(t, append([]string{"admin", "audit", "verify"}, args...)...)
	lines := strings.Split(strings.TrimSpace(out), "\n")
	if code != 0 || len(lines) != 3 || lines[0] != "audit chain: ok" {
		t.Fatalf("verify %v: %d %s %s", args, code, out, errs)
	}
	return strings.TrimPrefix(lines[1], "entries: "), strings.TrimPrefix(lines[2], "head: ")
}

func verifyFails(t *testing.T, want string, args ...string) {
	t.Helper()
	out, errs, code := runCLI(t, append([]string{"admin", "audit", "verify"}, args...)...)
	if code != 1 || out != "" || !strings.Contains(errs, want) {
		t.Fatalf("verify %v: %d %q %q, want %q", args, code, out, errs, want)
	}
}

func TestAdminAuditVerify(t *testing.T) {
	dir := t.TempDir()
	t.Chdir(dir)
	db := filepath.Join(dir, "orbit.db")
	t.Setenv("ORBIT_DATABASE_PATH", db)
	t.Setenv("ORBIT_ADMIN_PASSWORD", "bootstrap password 1")

	// A mistyped path is not an empty, intact chain.
	verifyFails(t, "orbit.db")
	if _, err := os.Stat(db); err == nil {
		t.Fatal("verify created a database")
	}
	if _, errs, code := runCLI(t, "migrate"); code != 0 {
		t.Fatal(errs)
	}
	if entries, head := verifyOK(t); entries != "0" || head != "none" {
		t.Fatalf("new database: %s %s", entries, head)
	}
	run := func(args ...string) {
		t.Helper()
		if _, errs, code := runCLI(t, args...); code != 0 {
			t.Fatalf("%v: %s", args, errs)
		}
	}
	run("admin", "bootstrap", "--username", "owner")
	entries, early := verifyOK(t)
	first, err := strconv.Atoi(entries)
	if err != nil || first == 0 {
		t.Fatal(entries)
	}
	for _, name := range []string{"one", "two", "three"} {
		run("admin", "token", "create", "--username", "owner", "--name", name, "--root")
	}
	entries, head := verifyOK(t)
	n := first + 3
	last := strconv.Itoa(n)
	if entries != last || !strings.HasPrefix(head, last+":") {
		t.Fatalf("%s %s", entries, head)
	}
	// Neither needs the secrets key, and an earlier head stays valid.
	verifyOK(t, "--head", early)
	verifyOK(t, "--head", head)
	for _, bad := range []string{last, "x:00", "0:" + strings.Repeat("0", 64), last + ":abcd"} {
		verifyFails(t, "invalid --head", "--head", bad)
	}
	verifyFails(t, "has another hash", "--head", last+":"+strings.Repeat("0", 64))

	good, err := os.ReadFile(db)
	if err != nil {
		t.Fatal(err)
	}
	restore := func() {
		t.Helper()
		for _, f := range []string{db + "-wal", db + "-shm"} {
			_ = os.Remove(f)
		}
		if err := os.WriteFile(db, good, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	for name, tc := range map[string]struct {
		stmts []string
		want  string
	}{
		"edited":  {[]string{`UPDATE audit_events SET actor_id = 'someone else' WHERE seq = 2`}, "broken at entry 2: hash mismatch"},
		"deleted": {[]string{`DELETE FROM audit_events WHERE seq = 2`}, "broken at entry 3: sequence gap"},
		"reordered": {[]string{`UPDATE audit_events SET seq = 100 WHERE seq = 2`, `UPDATE audit_events SET seq = 2 WHERE seq = 3`,
			`UPDATE audit_events SET seq = 3 WHERE seq = 100`}, "broken at entry 2"},
	} {
		t.Run(name, func(t *testing.T) {
			restore()
			execSQL(t, db, tc.stmts...)
			verifyFails(t, tc.want)
		})
	}
	// The chain alone cannot show that its newest entry is gone; the head can.
	restore()
	execSQL(t, db, `DELETE FROM audit_events WHERE seq = `+last)
	if entries, _ := verifyOK(t); entries != strconv.Itoa(n-1) {
		t.Fatal(entries)
	}
	verifyFails(t, "entry "+last+" is missing", "--head", head)
}
