package auth

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"time"

	"github.com/aurimasniekis/go-x/auth/session"
	"github.com/aurimasniekis/go-x/auth/sqlstore"

	"github.com/aurimasniekis/go-orbit/internal/audit"
	"github.com/aurimasniekis/go-orbit/internal/platform/ids"
	"github.com/aurimasniekis/go-orbit/internal/platform/reqmeta"
	"github.com/aurimasniekis/go-orbit/internal/store"
)

// Session is a web session as shown to its user.
type Session struct {
	ID             string    `json:"id"`
	Method         string    `json:"method" enum:"password,oidc,break_glass"`
	CreatedAt      time.Time `json:"created_at"`
	LastSeenAt     time.Time `json:"last_seen_at"`
	ExpiresAt      time.Time `json:"expires_at" doc:"Absolute expiry; the session also ends after the idle timeout."`
	IP             string    `json:"ip,omitempty"`
	UserAgent      string    `json:"user_agent,omitempty"`
	Current        bool      `json:"current"`
	SecondFactorOK bool      `json:"second_factor_ok"`
}

// SessionInfo is the validated session attached to a request.
type SessionInfo struct {
	ID        string
	UserID    string
	CSRFToken string
	Method    string
	Limit     LimitReason
	token     string // the cookie value, which confirms or replaces the session
}

// Format prints the session's ID only: never the cookie value or CSRF token.
func (i SessionInfo) Format(f fmt.State, _ rune) { _, _ = fmt.Fprintf(f, "session(%s)", i.ID) }

// LogValue logs the session's ID only.
func (i SessionInfo) LogValue() slog.Value { return slog.StringValue(i.ID) }

// sessionRetention is how long an ended session's row is kept.
const sessionRetention = 7 * 24 * time.Hour

// Reasons stored with an ended session, next to go-x's own (signed out, rotated).
const (
	endedByUser          = "ended_by_user"
	endedPasswordChanged = "password_changed"
	endedPasswordReset   = "password_reset"
	endedUserDisabled    = "user_disabled"
)

// newSessions builds the session manager over the auth_sessions table, which
// Orbit's migrations create. It panics on an inconsistent option, which the
// configuration check rules out.
func (s *Service) newSessions() *session.Manager {
	m, err := session.NewManager(sessionStore{sqlstore.Sessions(s.db.SQLite()), s.db.W},
		session.WithNamespace("orbit"),
		session.WithHasher(plainSHA256{}),
		session.WithClock(s.now),
		session.WithIDFunc(func() string { return ids.NewAt(ids.Session, s.now()) }),
		session.WithIdle(s.o.IdleTimeout),
		session.WithAbsolute(s.o.AbsoluteTimeout),
		// go-x wants it shorter than the idle timeout, which may be tiny.
		session.WithTouchEvery(min(30*time.Second, s.o.IdleTimeout/2)),
	)
	if err != nil {
		panic(err)
	}
	return m
}

// touchTimeout bounds recording a session's use; it equals the database's busy
// timeout.
const touchTimeout = 10 * time.Second

// sessionStore is go-x's store, except that recording a use is one attempt.
// go-x retries a busy write transaction, so while another process held the
// write lock a request would wait several busy timeouts for a write whose
// failure does not matter.
type sessionStore struct {
	sqlstore.SessionStore
	w *sql.DB
}

// Touch moves last_seen_at forward.
func (st sessionStore) Touch(ctx context.Context, digest []byte, at time.Time) error {
	ctx, cancel := context.WithTimeout(ctx, touchTimeout)
	defer cancel()
	_, err := st.w.ExecContext(ctx, `UPDATE auth_sessions SET last_seen_at = max(last_seen_at, ?) WHERE digest = ?`, ms(at), digest)
	return err
}

// sessionError translates go-x's refusal. Any other error means that the
// session could not be checked.
func sessionError(err error) error {
	if errors.Is(err, session.ErrUnauthorized) {
		return ErrSessionInvalid
	}
	return err
}

func rateKeyUser(username string) string { return "u:" + strings.ToLower(strings.TrimSpace(username)) }

// reserve takes one attempt from the account's and the client address's
// budgets before a credential is checked, so concurrent requests cannot all
// pass a check made before the first failure is recorded. The returned
// refund gives the attempt back when the credential was right (successes do
// not count against the budget).
func (s *Service) reserve(ctx context.Context, username string) (refund func(), err error) {
	uk, ak := rateKeyUser(username), "a:"+reqmeta.RateKey(reqmeta.From(ctx).IP)
	refundUser, wait, ok := s.acct.Reserve(uk)
	if !ok {
		return nil, RateLimitedError{RetryAfter: wait}
	}
	refundAddr, wait, ok := s.addr.Reserve(ak)
	if !ok {
		refundUser()
		return nil, RateLimitedError{RetryAfter: wait}
	}
	return func() {
		refundUser()
		refundAddr()
	}, nil
}

// SignIn verifies a username and password and creates a session. Unknown
// users and wrong passwords produce the same error and take the same time.
func (s *Service) SignIn(ctx context.Context, username, password string) (string, *SessionInfo, error) {
	if !s.PasswordLoginAllowed(username) {
		return "", nil, ErrPasswordLoginDisabled
	}
	refund, err := s.reserve(ctx, username)
	if err != nil {
		s.count("sign_in", "rate_limited")
		s.auditDirect(ctx, audit.Entry{Action: "auth.sign_in", Outcome: audit.Denied, Details: map[string]any{"username": username, "reason": "rate_limited"}})
		return "", nil, err
	}
	u, err := s.userByName(ctx, s.db.R, strings.TrimSpace(username))
	ok := false
	if err == nil && u.passwordHash.Valid && !u.Disabled {
		var rehash bool
		ok, rehash = VerifyPassword(u.passwordHash.String, password)
		if ok && rehash {
			if h, err := HashPassword(password, 1); err == nil {
				_, _ = s.db.W.ExecContext(ctx, `UPDATE users SET password_hash = ? WHERE id = ?`, h, u.ID)
			}
		}
	} else {
		VerifyDummy(password)
	}
	if !ok {
		s.count("sign_in", "failure")
		s.auditDirect(ctx, audit.Entry{Action: "auth.sign_in", Outcome: audit.Failed, ActorID: "anonymous", ActorKind: "anonymous",
			Details: map[string]any{"username": username}})
		return "", nil, ErrInvalidCredentials
	}
	refund()
	method := "password"
	if !s.o.PasswordLogin {
		method = "break_glass"
	}
	tok, info, err := s.createSession(ctx, u, method, !u.TOTPEnabled)
	if err != nil {
		return "", nil, err
	}
	s.count("sign_in", "success")
	return tok, info, nil
}

func (s *Service) createSession(ctx context.Context, u *userRow, method string, secondFactorOK bool) (string, *SessionInfo, error) {
	now := s.now()
	m := reqmeta.From(ctx)
	var tok string
	var sess session.Session
	err := s.tx(ctx, func(tx *store.Tx) error {
		// The credential was checked before this transaction. A user disabled
		// or given a new password since then had their sessions ended; this
		// one must not outlive that.
		cur, err := s.userByID(ctx, tx, u.ID)
		if errors.Is(err, ErrNotFound) {
			return ErrInvalidCredentials
		}
		if err != nil {
			return err
		}
		if cur.Disabled || (method != "oidc" && !sameTime(cur.PasswordAt, u.PasswordAt)) {
			return ErrInvalidCredentials
		}
		tok, sess, err = s.sessions.CreateTx(ctx, tx, session.CreateInput{UserID: u.ID, Method: method, Limited: !secondFactorOK,
			IP: m.IP, UserAgent: m.UserAgent})
		if err != nil {
			return err
		}
		actx := audit.WithActor(ctx, audit.Actor{ID: u.ID, Kind: string(KindUser)})
		details := map[string]any{"method": method, "session_id": sess.ID}
		if !secondFactorOK {
			details["second_factor"] = "pending"
		}
		if method == "break_glass" {
			details["break_glass"] = true
		}
		return audit.Record(actx, tx, now, audit.Entry{Action: "auth.sign_in", TargetKind: "user", TargetID: u.ID, Details: details})
	})
	if err != nil {
		return "", nil, err
	}
	_, info := s.describeSession(u, sess, tok)
	return tok, info, nil
}

func sameTime(a, b *time.Time) bool {
	if a == nil || b == nil {
		return a == b
	}
	return a.Equal(*b)
}

func (s *Service) limitFor(u *userRow, method string, secondFactorOK bool) LimitReason {
	switch {
	case !secondFactorOK:
		return LimitSecondFactor
	case s.o.RequireTOTP && !u.TOTPEnabled && method != "oidc":
		return LimitTOTPEnrollment
	}
	return LimitNone
}

// ErrSessionInvalid means the cookie does not name a live session.
var ErrSessionInvalid = errors.New("session expired or signed out")

// ValidateSession resolves a session cookie value. It enforces revocation,
// idle and absolute expiry, and the user's current state, so ending a
// session or disabling a user takes effect on the next request.
// ErrSessionInvalid means the session is refused; any other error means it
// could not be checked.
func (s *Service) ValidateSession(ctx context.Context, token string, touch bool) (*Principal, *SessionInfo, error) {
	sess, err := s.sessions.Validate(ctx, token)
	if err != nil {
		return nil, nil, sessionError(err)
	}
	u, err := s.sessionUser(ctx, sess)
	if err != nil {
		return nil, nil, err
	}
	// Only an accepted request counts as use: a refused session must not be
	// kept from going idle.
	if touch {
		if sess, err = s.sessions.Authenticate(ctx, token); err != nil {
			return nil, nil, sessionError(err)
		}
	}
	p, info := s.describeSession(u, sess, token)
	return p, info, nil
}

// sessionUser returns the user of a live session, or ErrSessionInvalid when
// they may not use it now: deleted, disabled, or a break-glass session after
// break-glass ended.
func (s *Service) sessionUser(ctx context.Context, sess session.Session) (*userRow, error) {
	u, err := s.userByID(ctx, s.db.R, sess.UserID)
	if errors.Is(err, ErrNotFound) {
		return nil, ErrSessionInvalid
	}
	if err != nil {
		return nil, err
	}
	if u.Disabled || (sess.Method == "break_glass" && !s.PasswordLoginAllowed(u.Username)) {
		return nil, ErrSessionInvalid
	}
	return u, nil
}

// describeSession returns the principal and the request's view of a session.
// Either proof of identity counts as recent: the password or a code.
func (s *Service) describeSession(u *userRow, sess session.Session, token string) (*Principal, *SessionInfo) {
	limit := s.limitFor(u, sess.Method, !sess.Limited)
	authAt := sess.AuthAt
	if sess.MFAAt.After(authAt) {
		authAt = sess.MFAAt
	}
	return &Principal{Kind: KindUser, UserID: u.ID, Username: u.Username, Role: u.Role, Perms: permSet(RolePermissions(u.Role)),
			AuthMethod: sess.Method, SessionID: sess.ID, Limit: limit, AuthAt: authAt},
		&SessionInfo{ID: sess.ID, UserID: u.ID, CSRFToken: s.sessions.CSRFToken(sess), Method: sess.Method, Limit: limit, token: token}
}

// SecondFactorResult is the session after an accepted code.
type SecondFactorResult struct {
	// Token is the new cookie value, or empty when the session was already
	// complete and keeps its cookie.
	Token     string
	Principal *Principal
	Session   *SessionInfo
}

// VerifySecondFactor accepts a TOTP code or a recovery code. A session that
// waits for it is replaced by a full one with a new cookie, ID and CSRF token;
// one that is full already stays as it is, because upload links and calendar
// connections name it by ID. Of several concurrent calls for a waiting session
// one wins; the others get ErrSessionInvalid and use up no code.
func (s *Service) VerifySecondFactor(ctx context.Context, info *SessionInfo, code string) (*SecondFactorResult, error) {
	u, err := s.userByID(ctx, s.db.R, info.UserID)
	if err != nil {
		return nil, err
	}
	refund, err := s.reserve(ctx, u.Username)
	if err != nil {
		return nil, err
	}
	now := s.now()
	var tok string
	var sess session.Session
	err = s.tx(ctx, func(tx *store.Tx) error {
		tok = ""
		details := map[string]any{}
		// The session goes first: whoever holds an ended one learns nothing
		// about the code.
		var err error
		sess, err = s.sessions.ReauthenticateTx(ctx, tx, info.token, session.ReauthInput{MFA: true})
		if errors.Is(err, session.ErrRotateRequired) {
			tok, sess, err = s.sessions.RotateTx(ctx, tx, info.token, session.RotateInput{MFA: true})
			details["previous_session_id"] = info.ID
		}
		if err != nil {
			return sessionError(err)
		}
		details["session_id"] = sess.ID
		if details["method"], err = s.checkCode(ctx, tx, u, code, now); err != nil {
			return err
		}
		return audit.Record(ctx, tx, now, audit.Entry{Action: "auth.second_factor", TargetKind: "user", TargetID: u.ID, Details: details})
	})
	if err != nil {
		if errors.Is(err, ErrInvalidCode) {
			s.count("second_factor", "failure")
			s.auditDirect(ctx, audit.Entry{Action: "auth.second_factor", Outcome: audit.Failed, TargetKind: "user", TargetID: u.ID})
		} else {
			refund()
		}
		return nil, err
	}
	refund()
	s.count("second_factor", "success")
	res := &SecondFactorResult{Token: tok}
	if tok == "" {
		tok = info.token
	}
	// Built without another read: the old cookie is dead, so nothing may keep
	// the new one from the browser.
	res.Principal, res.Session = s.describeSession(u, sess, tok)
	return res, nil
}

// Reauthenticate refreshes the session's authentication time after the user
// proves their identity again with their password or an authenticator code. The
// cookie, ID and CSRF token stay, so other tabs are not disturbed.
func (s *Service) Reauthenticate(ctx context.Context, info *SessionInfo, password, code string) error {
	userID := info.UserID
	u, err := s.userByID(ctx, s.db.R, userID)
	if err != nil {
		return err
	}
	refund, err := s.reserve(ctx, u.Username)
	if err != nil {
		return err
	}
	now := s.now()
	ok := false
	step := int64(-1)
	switch {
	case password != "" && u.passwordHash.Valid:
		ok, _ = VerifyPassword(u.passwordHash.String, password)
	case code != "" && u.TOTPEnabled:
		step, ok = s.userTOTPStep(ctx, u, code, now)
	}
	if !ok {
		s.auditDirect(ctx, audit.Entry{Action: "auth.reauth", Outcome: audit.Failed, TargetKind: "user", TargetID: userID})
		return ErrInvalidCredentials
	}
	err = s.tx(ctx, func(tx *store.Tx) error {
		if _, err := s.sessions.ReauthenticateTx(ctx, tx, info.token, session.ReauthInput{Reauthenticated: step < 0, MFA: step >= 0}); err != nil {
			return sessionError(err)
		}
		if step >= 0 {
			if err := useTOTPStep(ctx, tx, userID, step); err != nil {
				return err
			}
		}
		return audit.Record(ctx, tx, now, audit.Entry{Action: "auth.reauth", TargetKind: "user", TargetID: userID})
	})
	if errors.Is(err, ErrInvalidCode) {
		s.auditDirect(ctx, audit.Entry{Action: "auth.reauth", Outcome: audit.Failed, TargetKind: "user", TargetID: userID,
			Details: map[string]any{"reason": "code_reused"}})
		return ErrInvalidCredentials
	}
	if err == nil {
		refund()
	}
	return err
}

// SignOut ends one session. Ending it twice is harmless. A session that was
// replaced in the meantime (another tab entered the code) is ErrSessionInvalid:
// the browser is signed in with the new one, whose cookie must stay.
func (s *Service) SignOut(ctx context.Context, info *SessionInfo) error {
	now := s.now()
	return s.tx(ctx, func(tx *store.Tx) error {
		ended, err := s.sessions.RevokeIDReportTx(ctx, tx, info.UserID, info.ID, session.ReasonLogout)
		if errors.Is(err, session.ErrNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		if !ended {
			var reason string
			if err := tx.QueryRowContext(ctx, `SELECT revoke_reason FROM auth_sessions WHERE id = ?`, info.ID).Scan(&reason); err != nil {
				return err
			}
			if reason == session.ReasonRotated {
				return ErrSessionInvalid
			}
			return nil
		}
		return audit.Record(ctx, tx, now, audit.Entry{Action: "auth.sign_out", TargetKind: "session", TargetID: info.ID})
	})
}

// ListSessions returns the user's live sessions, newest first.
func (s *Service) ListSessions(ctx context.Context, userID, currentID string) ([]Session, error) {
	live, err := s.sessions.List(ctx, userID)
	if err != nil {
		return nil, err
	}
	out := make([]Session, 0, len(live))
	for _, ss := range slices.Backward(live) {
		out = append(out, Session{ID: ss.ID, Method: ss.Method, CreatedAt: ss.CreatedAt.UTC(), LastSeenAt: ss.LastSeenAt.UTC(),
			ExpiresAt: ss.ExpiresAt.UTC(), IP: ss.IP, UserAgent: ss.UserAgent, Current: ss.ID == currentID, SecondFactorOK: !ss.Limited})
	}
	return out, nil
}

// RevokeSession ends one of the user's sessions. It takes effect on that
// session's next request. An unknown, foreign or already ended session is
// ErrNotFound.
func (s *Service) RevokeSession(ctx context.Context, userID, sessionID string) error {
	now := s.now()
	return s.tx(ctx, func(tx *store.Tx) error {
		ended, err := s.sessions.RevokeIDReportTx(ctx, tx, userID, sessionID, endedByUser)
		if errors.Is(err, session.ErrNotFound) || (err == nil && !ended) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		return audit.Record(ctx, tx, now, audit.Entry{Action: "auth.session.revoke", TargetKind: "session", TargetID: sessionID})
	})
}

// revokeUserSessions ends the user's sessions, except the one named exceptID.
func (s *Service) revokeUserSessions(ctx context.Context, tx *store.Tx, userID, exceptID, reason string) error {
	_, err := s.sessions.RevokeUserTx(ctx, tx, userID, exceptID, reason)
	return err
}

// PurgeSessions deletes sessions that ended a while ago and expired OIDC flows.
func (s *Service) PurgeSessions(ctx context.Context) error {
	_, err := sqlstore.Purge(ctx, s.db.SQLite(), s.now(), sqlstore.PurgeOptions{SessionIdle: s.o.IdleTimeout, SessionRetention: sessionRetention,
		Stores: sqlstore.NewStoreSet(sqlstore.StoreSessions, sqlstore.StoreOIDCStates)})
	return err
}

// auditDirect records an entry that belongs to no change (failures), in a
// transaction of its own. Never call it from inside a transaction: it would
// wait for the writer that transaction holds.
func (s *Service) auditDirect(ctx context.Context, e audit.Entry) {
	if err := s.tx(ctx, func(tx *store.Tx) error { return audit.Record(ctx, tx, s.now(), e) }); err != nil {
		s.log.WarnContext(ctx, "audit.write_failed", "action", e.Action, "err", err)
	}
}

// SessionCan reports whether a session may still be used and its user's role,
// as it is now, holds perm. A session may be used while it is not revoked
// (signed out or ended from settings), within its absolute lifetime, and its
// user not disabled. The idle timeout does not count, so a quiet tab keeps its
// stream. Long-lived streams re-check it while they run.
func (s *Service) SessionCan(ctx context.Context, sessionID string, perm Permission) (bool, error) {
	var role string
	err := s.db.R.QueryRowContext(ctx, `SELECT u.role FROM auth_sessions s JOIN users u ON u.id = s.user_id
		WHERE s.id = ? AND s.revoked_at = 0 AND s.expires_at > ? AND u.disabled_at IS NULL`, sessionID, ms(s.now())).Scan(&role)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	return err == nil && slices.Contains(RolePermissions(Role(role)), perm), err
}
