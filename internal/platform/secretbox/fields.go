package secretbox

import "github.com/aurimasniekis/go-x/keyring"

// Field is a column of sealed values.
type Field struct {
	Table, IDColumn, Column string

	purpose keyring.Purpose
	// legacyAAD is what Orbit 0.4 and older bound a row's value to; nil for
	// a column that held plain values.
	legacyAAD func(id string) string
}

// The sealed columns. Purposes and names are part of the sealed values:
// changing one makes the stored values unreadable.
var (
	WebhookSecret = Field{"people", "id", "secret_enc", "webhook",
		func(id string) string { return "person|" + id + "|secret" }}
	WebhookPrevSecret = Field{"people", "id", "prev_secret_enc", "webhook",
		func(id string) string { return "person|" + id + "|prev_secret" }}
	WebhookHeaders = Field{"people", "id", "headers_enc", "webhook",
		func(id string) string { return "person|" + id + "|headers" }}
	PushPrivateKey = Field{"push_vapid", "id", "private_enc", "push",
		func(string) string { return "push_vapid.private_enc" }}
	CalendarCredentials = Field{"calendar_accounts", "id", "credentials_enc", "calendar",
		func(id string) string { return "calendar_account|" + id + "|credentials" }}
	CalendarVerifier = Field{"calendar_oauth_states", "state_hash", "verifier_enc", "calendar",
		func(id string) string { return "calendar_oauth_state|" + id + "|verifier" }}
	TOTPSecret     = Field{"users", "id", "totp_secret", "totp", nil}
	TOTPEnrollment = Field{"totp_enrollments", "user_id", "secret", "totp", nil}
)

// Fields lists every sealed column.
func Fields() []Field {
	return []Field{WebhookSecret, WebhookPrevSecret, WebhookHeaders, PushPrivateKey, CalendarCredentials, CalendarVerifier,
		TOTPSecret, TOTPEnrollment}
}

// String names the column.
func (f Field) String() string { return f.Table + "." + f.Column }

func (f Field) aad(id string) []byte { return keyring.AAD(f.Table, f.Column, id) }
