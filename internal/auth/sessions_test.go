package auth

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/store/storetest"
	"github.com/aurimasniekis/go-x/sqlitedb"
)

func signIn(t *testing.T, s *Service, ctx context.Context) (string, *SessionInfo) {
	t.Helper()
	tok, info, err := s.SignIn(ctx, "ann", testPassword)
	if err != nil {
		t.Fatal(err)
	}
	return tok, info
}

func validate(t *testing.T, s *Service, ctx context.Context, tok string) (*Principal, *SessionInfo) {
	t.Helper()
	p, info, err := s.ValidateSession(ctx, tok, false)
	if err != nil {
		t.Fatal(err)
	}
	return p, info
}

func refused(t *testing.T, s *Service, ctx context.Context, tok string) {
	t.Helper()
	if _, _, err := s.ValidateSession(ctx, tok, true); !errors.Is(err, ErrSessionInvalid) {
		t.Fatalf("not refused: %v", err)
	}
}

func queryInt(t *testing.T, s *Service, q string, args ...any) (n int64) {
	t.Helper()
	if err := s.db.R.QueryRow(q, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// The code replaces a waiting session: new cookie, ID and CSRF token, the same
// absolute end, and the old cookie is dead.
func TestSecondFactorReplacesTheSession(t *testing.T) {
	s, clk, ctx, u := newTestService(t)
	secret := enableTOTP(t, s, clk, ctx, u)
	old, info := signIn(t, s, ctx)
	end := queryInt(t, s, `SELECT expires_at FROM auth_sessions WHERE id = ?`, info.ID)
	clk.Advance(time.Hour)
	res, err := s.VerifySecondFactor(ctx, info, code(t, secret, clk.Now()))
	if err != nil {
		t.Fatal(err)
	}
	refused(t, s, ctx, old)
	p, cur := validate(t, s, ctx, res.Token)
	if res.Token == old || cur.ID == info.ID || cur.CSRFToken == info.CSRFToken || cur.CSRFToken == "" || *cur != *res.Session {
		t.Fatalf("not replaced: %v to %v", info, cur)
	}
	if p.Limit != LimitNone || res.Principal.Limit != LimitNone || !p.RecentlyAuthenticated(clk.Now(), time.Minute) {
		t.Fatalf("limit %q, authenticated at %v", p.Limit, p.AuthAt)
	}
	if got := queryInt(t, s, `SELECT expires_at FROM auth_sessions WHERE id = ?`, cur.ID); got != end {
		t.Fatalf("the absolute end moved from %d to %d", end, got)
	}
	if n := queryInt(t, s, `SELECT count(*) FROM audit_events WHERE action = 'auth.second_factor' AND
		json_extract(details, '$.session_id') = ? AND json_extract(details, '$.previous_session_id') = ?`, cur.ID, info.ID); n != 1 {
		t.Fatalf("%d audit entries name both sessions", n)
	}

	// A full session that enters a code again stays the same.
	clk.Advance(time.Minute)
	again, err := s.VerifySecondFactor(ctx, cur, code(t, secret, clk.Now()))
	if err != nil {
		t.Fatal(err)
	}
	if again.Token != "" || again.Session.ID != cur.ID || again.Session.CSRFToken != cur.CSRFToken {
		t.Fatal("a full session was replaced")
	}
	validate(t, s, ctx, res.Token)
}

// Two right codes at once for one waiting session: one wins, and the other's
// recovery code can still be used.
func TestSecondFactorRaceHasOneWinner(t *testing.T) {
	s, clk, ctx, u := newTestService(t)
	enableTOTP(t, s, clk, ctx, u)
	codes, err := s.RegenerateRecoveryCodes(ctx, u.ID)
	if err != nil {
		t.Fatal(err)
	}
	_, info := signIn(t, s, ctx)
	type result struct {
		res *SecondFactorResult
		err error
	}
	results := make(chan result)
	for _, c := range codes[:4] {
		go func() {
			res, err := s.VerifySecondFactor(ctx, info, c)
			results <- result{res, err}
		}()
	}
	won := 0
	for range 4 {
		switch r := <-results; {
		case r.err == nil:
			won++
			validate(t, s, ctx, r.res.Token)
		case !errors.Is(r.err, ErrSessionInvalid):
			t.Errorf("a loser got %v", r.err)
		}
	}
	if left, err := s.RecoveryCodesRemaining(ctx, u.ID); won != 1 || err != nil || left != recoveryCodeCount-1 {
		t.Fatalf("%d winners, %d codes left (%v)", won, left, err)
	}
}

// With the first commit refused as busy, the cookie returned is the stored one.
func TestSecondFactorSurvivesABusyCommit(t *testing.T) {
	busy := &storetest.BusyCommits{}
	s, clk, ctx, u := newTestService(t, busy.Options()...)
	secret := enableTOTP(t, s, clk, ctx, u)
	busy.Arm(nil)
	_, info := signIn(t, s, ctx)
	if n := busy.Disarm(); n != 1 {
		t.Fatalf("%d busy commits at sign-in", n)
	}
	busy.Arm(nil)
	res, err := s.VerifySecondFactor(ctx, info, code(t, secret, clk.Now()))
	if n := busy.Disarm(); err != nil || n != 1 {
		t.Fatalf("%v, %d busy commits", err, n)
	}
	validate(t, s, ctx, res.Token)
	if n := queryInt(t, s, `SELECT count(*) FROM auth_sessions`); n != 2 {
		t.Fatalf("%d sessions, want the old and the new one", n)
	}
}

// Confirmations keep the cookie, ID and CSRF token, also several at once.
func TestConfirmationsKeepTheSession(t *testing.T) {
	s, clk, ctx, u := newTestService(t)
	tok, info := signIn(t, s, ctx)
	same := func(step string) {
		t.Helper()
		p, cur := validate(t, s, ctx, tok)
		if *cur != *info || !p.RecentlyAuthenticated(clk.Now(), time.Minute) {
			t.Fatalf("%s: %v became %v, authenticated at %v", step, info, cur, p.AuthAt)
		}
	}
	clk.Advance(time.Hour)
	if _, _, other := parallel(4, func() error {
		if err := s.Reauthenticate(ctx, info, testPassword, ""); err != nil {
			t.Error(err)
		}
		return nil
	}); other != 4 {
		t.Fatal("a confirmation failed")
	}
	same("password")

	clk.Advance(time.Hour)
	en, err := s.StartTOTPEnrollment(ctx, u.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.ConfirmTOTPEnrollment(ctx, u.ID, info, code(t, en.Secret, clk.Now())); err != nil {
		t.Fatal(err)
	}
	same("enrolment")

	clk.Advance(time.Hour)
	if err := s.Reauthenticate(ctx, info, "", code(t, en.Secret, clk.Now())); err != nil {
		t.Fatal(err)
	}
	same("code")

	other, _ := signIn(t, s, ctx)
	clk.Advance(time.Hour)
	if err := s.ChangePassword(ctx, u.ID, info, testPassword, "another long password"); err != nil {
		t.Fatal(err)
	}
	same("password change")
	refused(t, s, ctx, other)
}

// A session that waits for its code cannot turn into a full one by enrolling
// or confirming the password.
func TestWaitingSessionStaysLimited(t *testing.T) {
	s, clk, ctx, u := newTestService(t)
	enableTOTP(t, s, clk, ctx, u)
	tok, info := signIn(t, s, ctx)
	if err := s.DisableTOTP(ctx, u.ID); err != nil {
		t.Fatal(err)
	}
	en, err := s.StartTOTPEnrollment(ctx, u.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.ConfirmTOTPEnrollment(ctx, u.ID, info, code(t, en.Secret, clk.Now())); !errors.As(err, new(ForbiddenError)) {
		t.Fatalf("enrolled: %v", err)
	}
	if err := s.Reauthenticate(ctx, info, testPassword, ""); err != nil {
		t.Fatal(err)
	}
	if p, _ := validate(t, s, ctx, tok); p.Limit != LimitSecondFactor {
		t.Fatalf("limit %q", p.Limit)
	}
	if p, err := s.PrincipalFor(ctx, Credential{UserID: u.ID, SessionID: info.ID}); err != nil || p.Limit != LimitSecondFactor {
		t.Fatalf("by ID: %+v %v", p, err)
	}
}

// A user's sessions end in the transaction that disables them or resets their
// password, and are deleted with the user.
func TestUserChangesEndTheirSessions(t *testing.T) {
	yes, pw := true, "a reset long password"
	for name, change := range map[string]func(*Service, context.Context, string) error{
		"disable": func(s *Service, ctx context.Context, id string) error {
			_, err := s.UpdateUser(ctx, id, UpdateUserInput{Disabled: &yes})
			return err
		},
		"reset": func(s *Service, ctx context.Context, id string) error {
			_, err := s.UpdateUser(ctx, id, UpdateUserInput{Password: &pw})
			return err
		},
		"set password": func(s *Service, ctx context.Context, id string) error { return s.SetPassword(ctx, id, pw) },
		"delete":       func(s *Service, ctx context.Context, id string) error { return s.DeleteUser(ctx, id) },
	} {
		t.Run(name, func(t *testing.T) {
			s, _, ctx, u := newTestService(t)
			if _, err := s.CreateUser(ctx, CreateUserInput{Username: "root", Role: RoleAdmin, Password: testPassword}); err != nil {
				t.Fatal(err)
			}
			one, info := signIn(t, s, ctx)
			two, _ := signIn(t, s, ctx)
			exec := func(q string) {
				t.Helper()
				if _, err := s.db.W.Exec(q); err != nil {
					t.Fatal(err)
				}
			}
			exec(`CREATE TRIGGER no_audit BEFORE INSERT ON audit_events BEGIN SELECT RAISE(ABORT, 'no audit'); END`)
			if err := change(s, ctx, u.ID); err == nil {
				t.Fatal("changed without an audit entry")
			}
			validate(t, s, ctx, one) // rolled back together
			exec(`DROP TRIGGER no_audit`)
			if err := change(s, ctx, u.ID); err != nil {
				t.Fatal(err)
			}
			refused(t, s, ctx, one)
			refused(t, s, ctx, two)
			if _, err := s.PrincipalFor(ctx, Credential{UserID: u.ID, SessionID: info.ID}); !errors.Is(err, ErrCredentialInvalid) {
				t.Fatalf("by ID: %v", err)
			}
			if n := queryInt(t, s, `SELECT count(*) FROM auth_sessions WHERE revoked_at = 0`); n != 0 {
				t.Fatalf("%d live sessions", n)
			}
			if n := queryInt(t, s, `SELECT count(*) FROM auth_sessions`); name == "delete" && n != 0 {
				t.Fatalf("%d rows of a deleted user", n)
			}
		})
	}
}

// A sign-in whose password was checked before a reset or a disable gets no
// session after it.
func TestSignInDoesNotOutliveAReset(t *testing.T) {
	s, clk, ctx, u := newTestService(t)
	stale, err := s.userByID(ctx, s.db.R, u.ID)
	if err != nil {
		t.Fatal(err)
	}
	clk.Advance(time.Second)
	if err := s.SetPassword(ctx, u.ID, "a reset long password"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.createSession(ctx, stale, "password", true); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("after a reset: %v", err)
	}
	if _, err := s.db.W.Exec(`UPDATE users SET disabled_at = 1`); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.createSession(ctx, stale, "oidc", true); !errors.Is(err, ErrInvalidCredentials) {
		t.Fatalf("after a disable: %v", err)
	}
}

func TestSignOut(t *testing.T) {
	s, clk, ctx, u := newTestService(t)
	secret := enableTOTP(t, s, clk, ctx, u)
	_, info := signIn(t, s, ctx)
	res, err := s.VerifySecondFactor(ctx, info, code(t, secret, clk.Now()))
	if err != nil {
		t.Fatal(err)
	}
	// A late sign-out of the replaced session must not clear the new cookie.
	if err := s.SignOut(ctx, info); !errors.Is(err, ErrSessionInvalid) {
		t.Fatalf("replaced session: %v", err)
	}
	validate(t, s, ctx, res.Token)
	for range 2 {
		if err := s.SignOut(ctx, res.Session); err != nil {
			t.Fatal(err)
		}
	}
	refused(t, s, ctx, res.Token)
	if n := queryInt(t, s, `SELECT count(*) FROM audit_events WHERE action = 'auth.sign_out'`); n != 1 {
		t.Fatalf("%d sign-out entries", n)
	}
	if err := s.RevokeSession(ctx, u.ID, res.Session.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("ended a session twice: %v", err)
	}
	_, other := signIn(t, s, ctx)
	if err := s.RevokeSession(ctx, "usr_other", other.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("ended a foreign session: %v", err)
	}
}

// A stream's check ignores the idle timeout and sees an end written by another
// process.
func TestSessionCan(t *testing.T) {
	s, clk, ctx, _ := newTestService(t)
	tok, info := signIn(t, s, ctx)
	clk.Advance(s.o.IdleTimeout + time.Minute)
	refused(t, s, ctx, tok)
	if ok, err := s.SessionCan(ctx, info.ID, PermItemsRead); err != nil || !ok {
		t.Fatalf("idle: %v %v", ok, err)
	}
	if _, err := s.db.W.Exec(`UPDATE auth_sessions SET revoked_at = 1`); err != nil {
		t.Fatal(err)
	}
	if ok, err := s.SessionCan(ctx, info.ID, PermItemsRead); err != nil || ok {
		t.Fatalf("ended: %v %v", ok, err)
	}
}

func TestPurgeKeepsEndedSessionsForAWhile(t *testing.T) {
	s, clk, ctx, _ := newTestService(t)
	_, info := signIn(t, s, ctx)
	signIn(t, s, ctx) // goes idle
	if err := s.SignOut(ctx, info); err != nil {
		t.Fatal(err)
	}
	for _, step := range []struct {
		wait time.Duration
		left int64
	}{{sessionRetention - time.Minute, 2}, {2 * time.Minute, 1}, {s.o.IdleTimeout, 0}} {
		clk.Advance(step.wait)
		if err := s.PurgeSessions(ctx); err != nil {
			t.Fatal(err)
		}
		if n := queryInt(t, s, `SELECT count(*) FROM auth_sessions`); n != step.left {
			t.Fatalf("%d sessions left, want %d", n, step.left)
		}
	}
}

// A session that cannot be looked up is not reported as refused.
// A refused request is not a use: a session that is refused long enough goes
// idle, and stays dead when the reason for the refusal is gone.
func TestRefusedSessionIsNotUsed(t *testing.T) {
	for name, c := range map[string]struct {
		refuse, allow func(*testing.T, *Service, string)
	}{
		"break-glass off": {
			func(_ *testing.T, s *Service, _ string) { s.o.BreakGlassUser = "" },
			func(_ *testing.T, s *Service, _ string) { s.o.BreakGlassUser = "ann" },
		},
		// Set directly: disabling through UpdateUser also ends the sessions.
		"user disabled": {
			func(t *testing.T, s *Service, id string) { setDisabled(t, s, id, 1) },
			func(t *testing.T, s *Service, id string) { setDisabled(t, s, id, nil) },
		},
	} {
		t.Run(name, func(t *testing.T) {
			s, clk, ctx, u := newTestService(t)
			s.o.PasswordLogin, s.o.BreakGlassUser, s.o.IdleTimeout = false, "ann", 30*time.Minute
			s.sessions = s.newSessions()
			tok, _ := signIn(t, s, ctx)
			c.refuse(t, s, u.ID)
			for range 10 {
				clk.Advance(20 * time.Minute)
				refused(t, s, ctx, tok)
			}
			c.allow(t, s, u.ID)
			refused(t, s, ctx, tok)
		})
	}
}

func setDisabled(t *testing.T, s *Service, userID string, at any) {
	t.Helper()
	if _, err := s.db.W.Exec(`UPDATE users SET disabled_at = ? WHERE id = ?`, at, userID); err != nil {
		t.Fatal(err)
	}
}

// While another connection holds the write lock, a request waits for one busy
// timeout at most to record the use, and is then answered.
func TestSessionUseUnderAWriteLock(t *testing.T) {
	const wait = time.Second
	s, clk, ctx, _ := newTestService(t, sqlitedb.WithBusyTimeout(wait))
	tok, _ := signIn(t, s, ctx)
	clk.Advance(time.Hour)

	var file string
	if err := s.db.R.QueryRow(`SELECT file FROM pragma_database_list WHERE name = 'main'`).Scan(&file); err != nil {
		t.Fatal(err)
	}
	other, err := sql.Open("sqlite", file)
	if err != nil {
		t.Fatal(err)
	}
	defer other.Close()
	conn, err := other.Conn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if _, err := conn.ExecContext(ctx, "BEGIN IMMEDIATE"); err != nil {
		t.Fatal(err)
	}

	start := time.Now()
	if _, _, err := s.ValidateSession(ctx, tok, true); err != nil {
		t.Fatal(err)
	}
	if d := time.Since(start); d > 2*wait {
		t.Fatalf("answered after %v", d)
	}
}

func TestSessionLookupFailure(t *testing.T) {
	s, _, ctx, u := newTestService(t)
	tok, info := signIn(t, s, ctx)
	if _, err := s.db.W.Exec(`ALTER TABLE auth_sessions RENAME TO gone`); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.ValidateSession(ctx, tok, true); err == nil || errors.Is(err, ErrSessionInvalid) {
		t.Fatalf("by cookie: %v", err)
	}
	if _, err := s.PrincipalFor(ctx, Credential{UserID: u.ID, SessionID: info.ID}); err == nil || errors.Is(err, ErrCredentialInvalid) {
		t.Fatalf("by ID: %v", err)
	}
}

func TestShortIdleTimeoutStarts(t *testing.T) {
	s, _, _, _ := newTestService(t)
	for _, d := range []time.Duration{time.Nanosecond, time.Second, 30 * time.Second} {
		s.o.IdleTimeout, s.o.AbsoluteTimeout = d, d
		s.newSessions() // panics on a refused option
	}
}

func TestSessionInfoPrintsNoSecrets(t *testing.T) {
	s, _, ctx, _ := newTestService(t)
	tok, info := signIn(t, s, ctx)
	for _, v := range []any{info, *info, &OIDCResult{Session: info}, struct{ S *SessionInfo }{info}} {
		for _, f := range []string{"%v", "%+v", "%#v", "%s", "%q"} {
			if out := fmt.Sprintf(f, v); strings.Contains(out, tok) || strings.Contains(out, info.CSRFToken) {
				t.Errorf("%s of %T shows a secret", f, v)
			}
		}
	}
	if got := info.LogValue().String(); got != info.ID {
		t.Errorf("logged as %q", got)
	}
}
