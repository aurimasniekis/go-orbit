package app

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/aurimasniekis/go-x/auth/otp"
	"github.com/aurimasniekis/go-x/clock"
	"github.com/aurimasniekis/go-x/sqlitedb"

	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/config"
	"github.com/aurimasniekis/go-orbit/internal/platform/secretbox"
	"github.com/aurimasniekis/go-orbit/internal/store/storetest"
	"github.com/aurimasniekis/go-orbit/internal/store/storetest/v040"
)

const otherKey = "ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA="

// v040Config is the configuration of an instance with a 0.4.0 database that
// holds a secret in every column that can.
func v040Config(t *testing.T, key string) config.Config {
	t.Helper()
	cfg := config.Defaults()
	cfg.Database.Path = filepath.Join(t.TempDir(), "orbit.db")
	cfg.Storage.Path = filepath.Join(t.TempDir(), "blobs")
	cfg.Secrets.Key = key
	v040.WriteSecrets(t, cfg.Database.Path)
	return cfg
}

// start starts and stops Orbit, with check, if any, in between, and returns
// what it logged.
func start(t *testing.T, cfg config.Config, o Options, check func(a *App)) (string, error) {
	t.Helper()
	var logs bytes.Buffer
	o.Log = slog.New(slog.NewTextHandler(&logs, nil))
	a, err := New(context.Background(), cfg, o)
	if err != nil {
		return logs.String(), err
	}
	if check != nil {
		check(a)
	}
	if err := a.Close(); err != nil {
		t.Fatal(err)
	}
	return logs.String(), nil
}

func mustStart(t *testing.T, cfg config.Config, check func(a *App)) string {
	t.Helper()
	logs, err := start(t, cfg, Options{}, check)
	if err != nil {
		t.Fatal(err)
	}
	return logs
}

// stored returns the raw values of the fixture's secrets, by name.
func stored(t *testing.T, path string) map[string]string {
	t.Helper()
	db, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	out := map[string]string{}
	for _, s := range v040.Secrets() {
		var v string
		if err := db.QueryRowContext(context.Background(), s.Query, s.ID).Scan(&v); err != nil {
			t.Fatalf("%s: %v", s.Name, err)
		}
		out[s.Name] = v
	}
	return out
}

func execSQL(t *testing.T, path, q string, args ...any) {
	t.Helper()
	db, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.ExecContext(context.Background(), q, args...); err != nil {
		t.Fatal(err)
	}
}

func backups(t *testing.T, path string) []string {
	t.Helper()
	m, err := filepath.Glob(path + ".pre-*")
	if err != nil {
		t.Fatal(err)
	}
	return m
}

// fieldOf maps the fixture's secrets to their columns.
var fieldOf = map[string]secretbox.Field{
	"webhook secret": secretbox.WebhookSecret, "previous webhook secret": secretbox.WebhookPrevSecret,
	"webhook headers": secretbox.WebhookHeaders, "push key": secretbox.PushPrivateKey,
	"CalDAV password": secretbox.CalendarCredentials, "Google token": secretbox.CalendarCredentials,
	"OAuth verifier": secretbox.CalendarVerifier, "authenticator": secretbox.TOTPSecret,
	"pending authenticator": secretbox.TOTPEnrollment,
}

// checkSecrets fails unless every secret is sealed by the keyring and opens
// to the plaintext Orbit 0.4.0 stored.
func checkSecrets(t *testing.T, a *App) {
	t.Helper()
	vals := stored(t, a.DB.Path())
	for _, s := range v040.Secrets() {
		v := vals[s.Name]
		if !strings.HasPrefix(v, secretbox.Prefix) {
			t.Errorf("%s is not sealed by the keyring", s.Name)
			continue
		}
		if got, err := a.box.Open(fieldOf[s.Name], s.ID, v); err != nil || got != s.Plain {
			t.Errorf("%s: %q, %v", s.Name, got, err)
		}
	}
}

// TestResealV040: the first start on a 0.4.0 database seals every secret
// with the keyring, after a backup; the features read them; the next start
// changes nothing. The key may be base64 or hex, or in the generated file.
func TestResealV040(t *testing.T) {
	for name, keys := range map[string][2]string{
		"base64, then hex":   {v040.Key, v040.KeyHex},
		"hex, then base64":   {v040.KeyHex, v040.Key},
		"generated key file": {"", ""},
	} {
		t.Run(name, func(t *testing.T) {
			cfg := v040Config(t, keys[0])
			if keys[0] == "" {
				if err := os.WriteFile(filepath.Join(filepath.Dir(cfg.Database.Path), SecretKeyFile), []byte(v040.Key+"\n"), 0o600); err != nil {
					t.Fatal(err)
				}
			}
			before := stored(t, cfg.Database.Path)
			clk := clock.NewFake(time.Date(2026, 12, 22, 9, 0, 0, 0, time.UTC))
			logs, err := start(t, cfg, Options{Clock: clk}, func(a *App) {
				checkSecrets(t, a)
				ctx := auth.WithPrincipal(context.Background(), auth.System)
				d, err := a.Svc.People.Destination(ctx, a.DB.R, v040.WebhookID)
				if err != nil || strings.Join(d.Secrets, " ") != "whsec_current whsec_previous" || d.Headers["X-Api-Key"] != "header value" {
					t.Errorf("webhook destination: %v, %v", d, err)
				}
				if a.Svc.Notifications.Push.PublicKey() != v040.VAPIDPublic {
					t.Error("the push key changed")
				}
				raw, err := otp.DecodeSecret(v040.TOTPSeed)
				if err != nil {
					t.Fatal(err)
				}
				var authenticator otp.TOTP
				// The fixture has no usable password hash.
				const pw = "a password for the test"
				if err := a.Auth.SetPassword(ctx, v040.UserID, pw); err != nil {
					t.Fatal(err)
				}
				u, err := a.Auth.GetUser(ctx, v040.UserID)
				if err != nil {
					t.Fatal(err)
				}
				_, sess, err := a.Auth.SignIn(ctx, u.Username, pw)
				if err != nil {
					t.Fatal(err)
				}
				if _, err := a.Auth.VerifySecondFactor(ctx, sess, authenticator.Code(raw, clk.Now().Unix()/30)); err != nil {
					t.Errorf("a code from an authenticator added in 0.4.0: %v", err)
				}
			})
			if err != nil {
				t.Fatal(err)
			}
			for _, s := range v040.Secrets() {
				if strings.Contains(logs, s.Plain) {
					t.Errorf("the log has the %s", s.Name)
				}
			}
			b, err := os.ReadFile(cfg.Database.Path)
			if err != nil {
				t.Fatal(err)
			}
			if bytes.Contains(b, []byte(v040.TOTPSeed)) || bytes.Contains(b, []byte(v040.EnrollSeed)) {
				t.Error("an authenticator secret is still in the database file")
			}
			baks := backups(t, cfg.Database.Path)
			if len(baks) != 1 {
				t.Fatalf("backups: %v", baks)
			}
			for n, v := range stored(t, baks[0]) {
				if v != before[n] {
					t.Errorf("the backup's %s is not the old value", n)
				}
			}

			after := stored(t, cfg.Database.Path)
			cfg.Secrets.Key = keys[1]
			mustStart(t, cfg, func(a *App) { checkSecrets(t, a) })
			for n, v := range stored(t, cfg.Database.Path) {
				if v != after[n] {
					t.Errorf("the second start changed the %s", n)
				}
			}
			if got := backups(t, cfg.Database.Path); len(got) != 1 {
				t.Errorf("backups after the second start: %v", got)
			}
		})
	}
}

// TestResealInterrupted stops the first start at each of its commits in turn:
// the next start finishes the work, and a backup has every old value.
func TestResealInterrupted(t *testing.T) {
	crash := errors.New("crash")
	afterKeys := 0
	for n := 1; ; n++ {
		cfg := v040Config(t, v040.Key)
		before := stored(t, cfg.Database.Path)
		commits, keyed := 0, false
		fault := sqlitedb.WithCommitFault(func(name string) error {
			if commits++; commits == n {
				if keyed {
					afterKeys++
				}
				return crash
			}
			keyed = keyed || name == "sqlkeystore.put-canary"
			return nil
		})
		_, err := start(t, cfg, Options{SQLite: []sqlitedb.Option{fault}}, nil)
		if commits < n {
			if err != nil {
				t.Fatal(err)
			}
			break // no commit was left to stop at
		}
		if err == nil {
			continue // a commit whose failure does not stop the start
		}
		if !errors.Is(err, crash) {
			t.Fatalf("commit %d: %v", n, err)
		}
		mustStart(t, cfg, func(a *App) {
			checkSecrets(t, a)
			if vacuumDue(t, a.DB.Path()) {
				t.Errorf("commit %d: the VACUUM is still due", n)
			}
		})
		baks := backups(t, cfg.Database.Path)
		if len(baks) == 0 {
			t.Fatalf("commit %d: no backup", n)
		}
		for name, v := range stored(t, baks[0]) {
			if v != before[name] {
				t.Errorf("commit %d: the backup's %s is not the old value", n, name)
			}
		}
	}
	if afterKeys == 0 {
		t.Fatal("no start was stopped between creating the keys and sealing with them")
	}
}

// A commit that finds the database busy runs again.
func TestResealBusy(t *testing.T) {
	cfg := v040Config(t, v040.Key)
	var busy storetest.BusyCommits
	busy.Arm(nil)
	if _, err := start(t, cfg, Options{SQLite: busy.Options()}, func(a *App) {
		if busy.Disarm() == 0 {
			t.Error("no commit failed")
		}
		checkSecrets(t, a)
	}); err != nil {
		t.Fatal(err)
	}
}

// A database with both old and new values: only the old ones change.
func TestResealMixed(t *testing.T) {
	cfg := v040Config(t, v040.Key)
	var old string
	for _, s := range v040.Secrets() {
		if s.Name == "CalDAV password" {
			old = stored(t, cfg.Database.Path)[s.Name]
		}
	}
	mustStart(t, cfg, nil)
	before := stored(t, cfg.Database.Path)
	execSQL(t, cfg.Database.Path, `UPDATE calendar_accounts SET credentials_enc = ? WHERE id = ?`, old, v040.CalDAVID)
	mustStart(t, cfg, func(a *App) { checkSecrets(t, a) })
	for n, v := range stored(t, cfg.Database.Path) {
		if n != "CalDAV password" && v != before[n] {
			t.Errorf("%s changed", n)
		}
	}
}

// A key that is wrong or missing stops the start before any secret is
// touched, and the right key works afterwards.
func TestSecretsWrongKey(t *testing.T) {
	cfg := v040Config(t, v040.Key)
	path, before := cfg.Database.Path, stored(t, cfg.Database.Path)
	refused := func(when string) {
		t.Helper()
		for _, key := range []string{otherKey, ""} {
			cfg.Secrets.Key = key
			if _, err := start(t, cfg, Options{}, nil); err == nil || !strings.Contains(err.Error(), "A lost secrets key") {
				t.Fatalf("%s, key %q: %v", when, key, err)
			}
		}
		if _, err := os.Stat(filepath.Join(filepath.Dir(path), SecretKeyFile)); !os.IsNotExist(err) {
			t.Fatalf("%s: a new key file was made: %v", when, err)
		}
		for n, v := range stored(t, path) {
			if v != before[n] {
				t.Fatalf("%s: %s changed", when, n)
			}
		}
		cfg.Secrets.Key = v040.Key
		mustStart(t, cfg, func(a *App) { checkSecrets(t, a) })
	}
	refused("0.4.0 values")
	before = stored(t, path)
	refused("keyring values")
}

// A value that was unreadable before the upgrade does not stop it, and a new
// one can be stored.
func TestResealUnreadableValue(t *testing.T) {
	cfg := v040Config(t, v040.Key)
	const dead = "v1.k000000000000.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
	execSQL(t, cfg.Database.Path, `UPDATE people SET secret_enc = ? WHERE id = ?`, dead, v040.WebhookID)
	logs := mustStart(t, cfg, func(a *App) {
		vals := stored(t, a.DB.Path())
		if vals["webhook secret"] != dead || !strings.HasPrefix(vals["push key"], secretbox.Prefix) {
			t.Fatal("the unreadable value changed, or the others did not")
		}
		ctx := auth.WithPrincipal(context.Background(), auth.System)
		if _, err := a.Svc.People.Destination(ctx, a.DB.R, v040.WebhookID); err == nil {
			t.Fatal("the unreadable secret was read")
		}
	})
	if !strings.Contains(logs, "secrets.unreadable") || !strings.Contains(logs, "people.secret_enc") {
		t.Fatalf("no warning: %s", logs)
	}
}

func TestResealWithoutBackup(t *testing.T) {
	cfg := v040Config(t, v040.Key)
	cfg.Database.BackupBeforeMigrate = false
	mustStart(t, cfg, func(a *App) { checkSecrets(t, a) })
	if b := backups(t, cfg.Database.Path); len(b) != 0 {
		t.Fatalf("backups: %v", b)
	}
}

// deletedSeed is the text of authenticator secrets that 0.4.0 deleted before
// the upgrade: no value holds it, only the free space of the file.
const deletedSeed = "DELETEDSEEDAAAAAAAAAAAAAAAAAAAAA"

// deletedConfig is v040Config after an enrolment was removed, as confirming
// one does, without secure_delete.
func deletedConfig(t *testing.T) config.Config {
	t.Helper()
	cfg := v040Config(t, v040.Key)
	execSQL(t, cfg.Database.Path, `INSERT INTO totp_enrollments(user_id, secret, created_at) VALUES (?, ?, 0)`,
		v040.UserID, strings.Repeat(deletedSeed, 4))
	execSQL(t, cfg.Database.Path, `DELETE FROM totp_enrollments WHERE user_id = ?`, v040.UserID)
	if !inFile(t, cfg.Database.Path, deletedSeed) {
		t.Fatal("the deleted secret is not in the file: the test shows nothing")
	}
	return cfg
}

// inFile reports whether the database file or its WAL holds text.
func inFile(t *testing.T, path, text string) bool {
	t.Helper()
	for _, p := range []string{path, path + "-wal"} {
		b, err := os.ReadFile(p)
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			t.Fatal(err)
		}
		if bytes.Contains(b, []byte(text)) {
			return true
		}
	}
	return false
}

func vacuumDue(t *testing.T, path string) bool {
	t.Helper()
	db, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var n int
	if err := db.QueryRowContext(context.Background(), `SELECT count(*) FROM vacuum_due`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n > 0
}

// checkWiped fails if an old authenticator secret is left in the database, or
// the VACUUM is still due.
func checkWiped(t *testing.T, path string) {
	t.Helper()
	for _, text := range []string{deletedSeed, v040.TOTPSeed, v040.EnrollSeed} {
		if inFile(t, path, text) {
			t.Errorf("%s is still in the database file", text)
		}
	}
	if vacuumDue(t, path) {
		t.Error("the VACUUM is still due")
	}
}

// The first start also removes what 0.4.0 had deleted, and later starts do
// not rewrite the file again.
func TestVacuumDeletedSecret(t *testing.T) {
	cfg := deletedConfig(t)
	mustStart(t, cfg, func(a *App) {
		checkWiped(t, a.DB.Path())
		checkSecrets(t, a)
	})
	checkWiped(t, cfg.Database.Path)
	again := func() error { return errors.New("VACUUM again") }
	if _, err := start(t, cfg, Options{beforeVacuum: again}, nil); err != nil {
		t.Fatal(err)
	}
}

// stoppedBeforeVacuum is deletedConfig after a start that stopped between the
// commit of the new values and the VACUUM.
func stoppedBeforeVacuum(t *testing.T) config.Config {
	t.Helper()
	cfg := deletedConfig(t)
	crash := errors.New("crash")
	if _, err := start(t, cfg, Options{beforeVacuum: func() error { return crash }}, nil); !errors.Is(err, crash) {
		t.Fatal(err)
	}
	if !vacuumDue(t, cfg.Database.Path) || !inFile(t, cfg.Database.Path, deletedSeed) {
		t.Fatal("no VACUUM is left to do")
	}
	return cfg
}

func TestVacuumAfterStop(t *testing.T) {
	cfg := stoppedBeforeVacuum(t)
	mustStart(t, cfg, func(a *App) {
		checkWiped(t, a.DB.Path())
		checkSecrets(t, a)
	})
}

// A VACUUM or checkpoint that another process is in the way of does not stop
// the start: it is warned about, and the next start does it.
func TestVacuumFails(t *testing.T) {
	for name, hold := range map[string][]string{
		"VACUUM finds the database busy": {`BEGIN IMMEDIATE`},
		"a reader blocks the checkpoint": {`BEGIN`, `SELECT count(*) FROM users`},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			cfg := deletedConfig(t)
			ctx := context.Background()
			other, err := sql.Open("sqlite", "file:"+cfg.Database.Path)
			if err != nil {
				t.Fatal(err)
			}
			defer other.Close()
			var conn *sql.Conn
			block := func() error {
				if conn, err = other.Conn(ctx); err != nil {
					return err
				}
				for _, q := range hold {
					if _, err := conn.ExecContext(ctx, q); err != nil {
						return err
					}
				}
				return nil
			}
			// The other process lets go once the warning is out: what follows
			// in the start writes too.
			var out bytes.Buffer
			release := func() {
				if _, err := conn.ExecContext(ctx, `ROLLBACK`); err != nil {
					t.Error(err)
				}
				conn.Close()
			}
			a, err := New(ctx, cfg, Options{beforeVacuum: block,
				Log: slog.New(onWarning{slog.NewTextHandler(&out, nil), "secrets.vacuum_failed", release})})
			if err != nil {
				t.Fatal(err)
			}
			checkSecrets(t, a)
			if err := a.Close(); err != nil {
				t.Fatal(err)
			}
			logs := out.String()
			if !strings.Contains(logs, "secrets.vacuum_failed") || !strings.Contains(logs, "restart Orbit") {
				t.Fatalf("no warning: %s", logs)
			}
			if !vacuumDue(t, cfg.Database.Path) {
				t.Fatal("the VACUUM is not due any more")
			}
			if logs := mustStart(t, cfg, nil); strings.Contains(logs, "secrets.vacuum_failed") {
				t.Fatal(logs)
			}
			checkWiped(t, cfg.Database.Path)
		})
	}
}

// onWarning calls do when the message is logged.
type onWarning struct {
	slog.Handler
	message string
	do      func()
}

func (h onWarning) Handle(ctx context.Context, r slog.Record) error {
	if r.Message == h.message {
		h.do()
	}
	return h.Handler.Handle(ctx, r)
}

// Several starts that find the VACUUM due all succeed.
func TestVacuumConcurrentStarts(t *testing.T) {
	cfg := stoppedBeforeVacuum(t)
	var wg sync.WaitGroup
	for range 3 {
		wg.Go(func() {
			a, err := New(context.Background(), cfg, Options{})
			if err != nil {
				t.Error(err)
				return
			}
			if err := a.Close(); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	mustStart(t, cfg, func(a *App) { checkSecrets(t, a) })
	checkWiped(t, cfg.Database.Path)
}

// With nothing to seal (web push is off, so there is no push key), the first
// start still removes the secret of an authenticator disabled in 0.4.0.
func TestVacuumDisabledAuthenticator(t *testing.T) {
	cfg := config.Defaults()
	cfg.Database.Path = filepath.Join(t.TempDir(), "orbit.db")
	cfg.Storage.Path = filepath.Join(t.TempDir(), "blobs")
	cfg.Secrets.Key = v040.Key
	cfg.Push.Enabled = false
	v040.Write(t, cfg.Database.Path)
	execSQL(t, cfg.Database.Path, `UPDATE users SET totp_secret = ?, totp_enabled_at = 1`, strings.Repeat(deletedSeed, 4))
	execSQL(t, cfg.Database.Path, `UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL`)
	if !inFile(t, cfg.Database.Path, deletedSeed) {
		t.Fatal("the removed secret is not in the file: the test shows nothing")
	}
	logs := mustStart(t, cfg, func(a *App) { checkWiped(t, a.DB.Path()) })
	if strings.Contains(logs, "secrets.resealed") {
		t.Fatalf("there was something to seal: %s", logs)
	}
	checkWiped(t, cfg.Database.Path)
}

// atVacuum records the temp_store a VACUUM runs with, and can fail it.
type atVacuum struct {
	*sql.Conn
	tempStore int
	fail      func() error
}

func (c *atVacuum) ExecContext(ctx context.Context, q string, args ...any) (sql.Result, error) {
	if q == `VACUUM` {
		if err := c.QueryRowContext(ctx, `PRAGMA temp_store`).Scan(&c.tempStore); err != nil {
			return nil, err
		}
		if c.fail != nil {
			return nil, c.fail()
		}
	}
	return c.Conn.ExecContext(ctx, q, args...)
}

// The VACUUM's copy of the database is made in a file, not in memory, and the
// connection is as before afterwards, also after an error.
func TestVacuumTempStore(t *testing.T) {
	// The values of PRAGMA temp_store.
	const inFileStore, inMemoryStore = 1, 2
	full := errors.New("disk full")
	for name, tc := range map[string]struct {
		cancel bool
		fail   error
	}{
		"success":            {},
		"error":              {fail: full},
		"cancelled meantime": {cancel: true, fail: context.Canceled},
	} {
		t.Run(name, func(t *testing.T) {
			mustStart(t, v040Config(t, v040.Key), func(a *App) {
				ctx, cancel := context.WithCancel(context.Background())
				defer cancel()
				conn, err := a.DB.W.Conn(context.Background())
				if err != nil {
					t.Fatal(err)
				}
				defer conn.Close()
				c := &atVacuum{Conn: conn}
				if tc.fail != nil {
					c.fail = func() error {
						if tc.cancel {
							cancel()
						}
						return tc.fail
					}
				}
				if err := rewrite(ctx, c); !errors.Is(err, tc.fail) {
					t.Errorf("error: %v", err)
				}
				if c.tempStore != inFileStore {
					t.Errorf("temp_store at the VACUUM: %d", c.tempStore)
				}
				var after int
				if err := conn.QueryRowContext(context.Background(), `PRAGMA temp_store`).Scan(&after); err != nil || after != inMemoryStore {
					t.Errorf("temp_store afterwards: %d, %v", after, err)
				}
			})
		})
	}
}

// value returns one text column of the database at path.
func value(t *testing.T, path, q, id string) string {
	t.Helper()
	db, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var v string
	if err := db.QueryRowContext(context.Background(), q, id).Scan(&v); err != nil {
		t.Fatal(err)
	}
	return v
}

// The statements in the security guide let Orbit start with a new key, before
// and after the secrets were sealed with the keyring.
func TestLostKeyProcedure(t *testing.T) {
	doc, err := os.ReadFile("../../docs/guides/security.md")
	if err != nil {
		t.Fatal(err)
	}
	_, rest, _ := strings.Cut(string(doc), "A lost secrets key")
	_, rest, _ = strings.Cut(rest, "```sql\n")
	stmts, _, ok := strings.Cut(rest, "```")
	if !ok {
		t.Fatal("the guide has no statements")
	}
	for _, upgraded := range []bool{false, true} {
		cfg := v040Config(t, v040.Key)
		if upgraded {
			mustStart(t, cfg, nil)
		}
		cfg.Secrets.Key = otherKey
		if _, err := start(t, cfg, Options{}, nil); err == nil {
			t.Fatal("started with another key")
		}
		// Before the upgrade, the authenticator statements can be left out.
		run := stmts
		if !upgraded {
			var kept []string
			for _, line := range strings.Split(stmts, "\n") {
				if !strings.HasPrefix(line, "DELETE FROM totp_enrollments") && !strings.HasPrefix(line, "UPDATE users") {
					kept = append(kept, line)
				}
			}
			if run = strings.Join(kept, "\n"); strings.Contains(run, "totp") {
				t.Fatal("the statements to leave out have changed")
			}
		}
		execSQL(t, cfg.Database.Path, run)
		mustStart(t, cfg, func(a *App) {
			if !upgraded {
				for _, s := range v040.Secrets() {
					if s.Name != "authenticator" {
						continue
					}
					if got, err := a.box.Open(secretbox.TOTPSecret, s.ID, value(t, a.DB.Path(), s.Query, s.ID)); err != nil || got != s.Plain {
						t.Errorf("the authenticator: %q, %v", got, err)
					}
				}
			}
			if old, err := unsealed(t.Context(), a.DB.R); err != nil || len(old) != 0 {
				t.Fatalf("%d old values left, %v", len(old), err)
			}
			if k := a.Svc.Notifications.Push.PublicKey(); k == "" || k == v040.VAPIDPublic {
				t.Fatal("no new push key")
			}
		})
	}
}
