package v040

import (
	"context"
	"database/sql"
	"testing"
)

// Key is the server key (bytes 1 to 32) that the values of WriteSecrets are
// sealed with, base64 and hex encoded.
const (
	Key    = "AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA="
	KeyHex = "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20"
)

// Rows that WriteSecrets adds or changes.
const (
	UserID       = "usr_01m9swffm04c0tvy67g7hbkmna" // has an authenticator
	EnrollingID  = "usr_01m9swffm04c0tvy67g7hbkn8f" // is adding one
	WebhookID    = "per_01m9swffm04c0tvy67g7hbkr0m"
	CalDAVID     = "cal_01m9swffm04c0tvy67g7hbkc01"
	GoogleID     = "cal_01m9swffm04c0tvy67g7hbkc02"
	StateHash    = "state-hash"
	VAPIDPublic  = "BLsXtrY2XI9UK4QjM8sCuTT3wriEtsw0gUSRSjchecxSeqUJzd9i6Nom171Lq-oFZ3Q02OfFeSKYxxEMLAjDm0s"
	VAPIDPrivate = "3xpXKl1cZoo8oPTu9tlNrG135246TD-g72-n64js_Mo"
	TOTPSeed     = "ERBKLMYT356CDAVFEQVIEBGKUE3VF342"
	EnrollSeed   = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"
)

// Secret is a stored secret: the statement that reads it for ID, and its
// plaintext.
type Secret struct{ Name, Query, ID, Plain string }

// Secrets are the values WriteSecrets stores.
func Secrets() []Secret {
	return []Secret{
		{"webhook secret", `SELECT secret_enc FROM people WHERE id = ?`, WebhookID, "whsec_current"},
		{"previous webhook secret", `SELECT prev_secret_enc FROM people WHERE id = ?`, WebhookID, "whsec_previous"},
		{"webhook headers", `SELECT headers_enc FROM people WHERE id = ?`, WebhookID, `{"X-Api-Key":"header value"}`},
		{"push key", `SELECT private_enc FROM push_vapid WHERE id = ?`, "1", VAPIDPrivate},
		{"CalDAV password", `SELECT credentials_enc FROM calendar_accounts WHERE id = ?`, CalDAVID, "caldav password"},
		{"Google token", `SELECT credentials_enc FROM calendar_accounts WHERE id = ?`, GoogleID, "google refresh token"},
		{"OAuth verifier", `SELECT verifier_enc FROM calendar_oauth_states WHERE state_hash = ?`, StateHash, "pkce verifier"},
		{"authenticator", `SELECT totp_secret FROM users WHERE id = ?`, UserID, TOTPSeed},
		{"pending authenticator", `SELECT secret FROM totp_enrollments WHERE user_id = ?`, EnrollingID, EnrollSeed},
	}
}

// WriteSecrets is Write, plus a secret in every column that holds one. The
// sealed values were made by the secretbox package of Orbit 0.4.0 with Key;
// authenticator secrets were not sealed then.
func WriteSecrets(t testing.TB, path string) {
	t.Helper()
	Write(t, path)
	db, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, s := range []struct {
		q    string
		args []any
	}{
		{`UPDATE people SET secret_enc = ?, prev_secret_enc = ?, headers_enc = ?, header_names = '["X-Api-Key"]', prev_secret_until = 4102444800000 WHERE id = ?`, []any{
			"v1.k10cf83db70ab.dht0QUyRojdpoeoBhqzjRzr2YJN3ffY2wDCSC1aM1L9_HA3X1zxU6nI",
			"v1.k10cf83db70ab.oWpU0miSKUucvcTPfFulDhqIAmMwjHa-DDQgqsCcfRdKkVCp3Hb-zY9z",
			"v1.k10cf83db70ab.JVb7xlCd2fyJx56Frp5-jcBs3eyCxqtvuye4OZfZMs5e7blDqvj57auJ5_t96DU7sDdJt4t-Qpo",
			WebhookID}},
		{`INSERT INTO push_vapid(id, public_key, private_enc, created_at) VALUES (1, ?, ?, 0)`, []any{VAPIDPublic,
			"v1.k10cf83db70ab.r2WD5pVv23CBPhYXIgusyfnRvuQFeIqCh1Xu5Nl6GaMG3AponSBV7f5nF8DtTsBx2raWCgdJeyFXtMVf3JmVqCWkoqvZVo4"}},
		{`INSERT INTO calendar_accounts(id, user_id, provider, display_name, credentials_enc, created_at, updated_at) VALUES
			(?, ?, 'caldav', 'CalDAV', ?, 0, 0), (?, ?, 'google', 'Google', ?, 0, 0)`, []any{
			CalDAVID, UserID, "v1.k10cf83db70ab.p5qox6UsU2SKej7qlQb5smx2sh5BIfXUaVOYXntkX6GpliE4Jg78nOIgrQ",
			GoogleID, UserID, "v1.k10cf83db70ab.nkTX1oOtgHxaVHnLaYZzIdyWQ4mKTZx5eZVmPvqw7Ez-ROLlU8BJgzWB0fd0FlOP"}},
		{`INSERT INTO calendar_oauth_states(state_hash, user_id, session_id, verifier_enc, expires_at, created_at) VALUES (?, ?, 'ses_1', ?, 4102444800000, 0)`, []any{
			StateHash, UserID, "v1.k10cf83db70ab.V-DYfTLl27LQW0VGreXZEkHeUcvQPL3bldT_N3FW8IKoifIM7Xg8_n8"}},
		{`UPDATE users SET totp_secret = ?, totp_enabled_at = 1 WHERE id = ?`, []any{TOTPSeed, UserID}},
		{`INSERT INTO totp_enrollments(user_id, secret, created_at) VALUES (?, ?, 0)`, []any{EnrollingID, EnrollSeed}},
	} {
		if _, err := db.ExecContext(context.Background(), s.q, s.args...); err != nil {
			t.Fatal(err)
		}
	}
}
