package app

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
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
				if err := a.Auth.Reauthenticate(ctx, "ses_1", v040.UserID, "", authenticator.Code(raw, clk.Now().Unix()/30)); err != nil {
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
		mustStart(t, cfg, func(a *App) { checkSecrets(t, a) })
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
		execSQL(t, cfg.Database.Path, stmts)
		mustStart(t, cfg, func(a *App) {
			if old, err := unsealed(t.Context(), a.DB.R); err != nil || len(old) != 0 {
				t.Fatalf("%d old values left, %v", len(old), err)
			}
			if k := a.Svc.Notifications.Push.PublicKey(); k == "" || k == v040.VAPIDPublic {
				t.Fatal("no new push key")
			}
		})
	}
}
