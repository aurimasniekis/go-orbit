// Package v041oauth provides a database written by Orbit 0.4.1 with OAuth
// connections of every kind.
//
// The rows were written by a server built from the v0.4.1 tag, through its
// HTTP API: register or create a client, consent, exchange the code, refresh,
// revoke. Only the metadata document client's row was inserted by SQL, so
// that 0.4.1 did not fetch a document. Besides the connections below it holds
// a consent page that was still open and a code that was not exchanged.
//
// Sessions, password hashes, the push key, the audit log and the event outbox
// are removed. The database stores tokens and client secrets as hashes only.
// Their plain values are the constants of this package: they were made for
// this file by a throwaway server on a loopback address and open nothing else.
package v041oauth

import (
	"bytes"
	"compress/gzip"
	_ "embed" // the fixture
	"io"
	"os"
	"testing"
	"time"
)

//go:embed orbit-0.4.1.db.gz
var data []byte

// PublicURL is http.public_url of the server that wrote the database: the
// issuer and the resource of every connection.
const PublicURL = "http://127.0.0.1:18431"

// The accounts.
const (
	Admin  = "admin"
	Member = "mia"
)

// Created is just after the database was written. The access tokens were
// valid for an hour from about then.
var Created = time.Date(2026, time.December, 22, 13, 37, 25, 0, time.UTC)

// Connection is one connected app and what that app has stored.
type Connection struct {
	Name       string // the client's name
	ClientID   string
	Kind       string // dcr, static or cimd
	AuthMethod string
	Secret     string // confidential clients
	Redirect   string // a registered redirect URI
	Access     string
	Refresh    string
	Used       string // a refresh token that was already exchanged
}

// PublicApp is the self-registered app. Besides Redirect it has registered
// http://127.0.0.1:33418/cb and http://localhost:33418/cb.
var PublicApp = Connection{
	Name:       "Registered app",
	ClientID:   "ocl_01maezh61q6gmfwmpd5yb2f815",
	Kind:       "dcr",
	AuthMethod: "none",
	Redirect:   "https://app.example.com/callback",
	Access:     "orb_at_igEBPd4_0w6NA81nNfVDJsw11CCikd6EwwERP7hK0iY",
	Refresh:    "orb_rt_7MzJy7FXW112ZAt_3iMIFHgAmjMmoi2jXkFVKRvfaVk",
}

// StaticPublicApp is a client an administrator created, without a secret.
var StaticPublicApp = Connection{
	Name:       "Static public",
	ClientID:   "ocl_01maezh61v40fg3vdry2tws8h1",
	Kind:       "static",
	AuthMethod: "none",
	Redirect:   "https://app.example.com/callback",
	Access:     "orb_at_SCnvaU6V85Dn3EkjvBcbq0CEVoaVSGpWLTsG7OtQ4CM",
	Refresh:    "orb_rt_NW79i_2Ll4wusSVsANlUUFF5BiCjpP6f0lJ2WTW8fEc",
}

// BasicApp is a client with a secret, sent with HTTP Basic.
var BasicApp = Connection{ //nolint:gosec // G101: throwaway secrets that open only the fixture
	Name:       "Static basic",
	ClientID:   "ocl_01maezh61zabb89nmbn02hm3m7",
	Kind:       "static",
	AuthMethod: "client_secret_basic",
	Secret:     "orb_cs_p_nwex4CcniAVAkEj640chP5Yj6P6cpGhF9j-M7j1PM",
	Redirect:   "https://app.example.com/callback",
	Access:     "orb_at_Hbzrqkasyv45ZZ6H__U6sLJgoNFezZtmL2Ou14aKg7c",
	Refresh:    "orb_rt_VU4q0tSpVlCPZknsLlBPdr_ap3SN3KqUJOCUg5qoigo",
}

// PostApp is a client with a secret, sent in the form.
var PostApp = Connection{ //nolint:gosec // G101: throwaway secrets that open only the fixture
	Name:       "Static post",
	ClientID:   "ocl_01maezh62301g4x47t87tqddma",
	Kind:       "static",
	AuthMethod: "client_secret_post",
	Secret:     "orb_cs_9Bc5fOJXHQNs03nselqKchaTVfmMZtWaUnr_si61YvA",
	Redirect:   "https://app.example.com/callback",
	Access:     "orb_at_x0s0cA0YJdyeptq89l25njMR5PoezyU_0cAAgXXaxsk",
	Refresh:    "orb_rt_ZHV9zEf3fqjvdCMgBqpAwt30WGAcx7Lpez9cRXDINFc",
}

// MetadataApp is a client identified by the URL of its metadata document.
var MetadataApp = Connection{
	Name:       "Metadata app",
	ClientID:   "https://client.example.com/oauth/client.json",
	Kind:       "cimd",
	AuthMethod: "none",
	Redirect:   "https://app.example.com/callback",
	Access:     "orb_at_ipzbLkJbBsYFknpUboxJ33-q0FBYgJgk-TuL4M7-990",
	Refresh:    "orb_rt_nSoTzdXt665PNINOEzQLRDtdJ70EXVvqmhAcR5sm-a4",
}

// NarrowedApp is a connection whose last refresh asked for items.read only.
var NarrowedApp = Connection{
	Name:       "Narrowed app",
	ClientID:   "ocl_01maezh62wbgn8sv11cf5qzvhd",
	Kind:       "dcr",
	AuthMethod: "none",
	Redirect:   "https://app.example.com/callback",
	Access:     "orb_at_B6GiFDEFku62HpS1C4N4V5dzXoM3XXYYw6FXoL7uSHQ",
	Refresh:    "orb_rt_r9vanK_sCk4bHaU1u6X4_9D4Ik-lfl4vXlQmJV9x6B8",
}

// RevokedApp is a connection the app has revoked.
var RevokedApp = Connection{
	Name:       "Revoked app",
	ClientID:   "ocl_01maezh632azq0qfcsgsgsby2g",
	Kind:       "dcr",
	AuthMethod: "none",
	Redirect:   "https://app.example.com/callback",
	Access:     "orb_at_WkArMMaD09-28pVmJfnHh5-OfvcZe1-5prvGJhQr6p8",
	Refresh:    "orb_rt_4RVWPxW_M74fovoHAoSi4JnCkI6WKX1pSMVGCj1LwYs",
}

// RotatedApp is a connection with a refresh token that has been used.
var RotatedApp = Connection{
	Name:       "Rotated app",
	ClientID:   "ocl_01maezh6363dqsa0wnbwhx1z7q",
	Kind:       "dcr",
	AuthMethod: "none",
	Redirect:   "https://app.example.com/callback",
	Access:     "orb_at_IKykyX96hqKWg2JHtWmO1cQ7qSPMdg0ziUgEyEoOo2A",
	Refresh:    "orb_rt_PK5GwdhYDJc6mwkUHf-YrVhZHiMXKdN0Ly9dqxK9Qlc",
	Used:       "orb_rt_Wx9nRnGlQRUzUUpF7oirEPdd6nV2uT2WMdWXRGshHfY",
}

// ReadOnlyApp is a connection for which the user unticked items.write.
var ReadOnlyApp = Connection{
	Name:       "Read only app",
	ClientID:   "ocl_01maezh63b7btth0a1a3q77hvm",
	Kind:       "dcr",
	AuthMethod: "none",
	Redirect:   "https://app.example.com/callback",
	Access:     "orb_at_7vOqSHRVEBaksvOJf_Xl9ygwXqP3ilLje4Tmtc077RY",
	Refresh:    "orb_rt_sXMrTV5ghzECr8tOq2HH62wusTGv8NqiiF-fVtPbvR8",
}

// MemberApp is the connection of the member.
var MemberApp = Connection{
	Name:       "Member app",
	ClientID:   "ocl_01maezh63f576q0jzsfvsxzfhz",
	Kind:       "dcr",
	AuthMethod: "none",
	Redirect:   "https://app.example.com/callback",
	Access:     "orb_at_642DTB-0pX6VwqWCZmhBUdhCJztDlJfK1zrpPE2_dVw",
	Refresh:    "orb_rt_i7eHoc-kSWDbszjOF5kzUPqr92vNx1xW1BX8GXyDIwQ",
}

// EndlessApp is a connection without an end date.
var EndlessApp = Connection{
	Name:       "Endless app",
	ClientID:   "ocl_01maezh6cwdphhjgs5wqv2jnyf",
	Kind:       "dcr",
	AuthMethod: "none",
	Redirect:   "https://app.example.com/callback",
	Access:     "orb_at_SYggaOFfRRckYBoi8-ow3lYsTf497lS3qPzv41kgvIc",
	Refresh:    "orb_rt_jtA8xT2vRMiKeylX501_N_p1Bys4aqvdvcm-Bf3Ho7I",
}

// Write writes the database to path.
func Write(t testing.TB, path string) {
	t.Helper()
	zr, err := gzip.NewReader(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	b, err := io.ReadAll(zr)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, b, 0o600); err != nil {
		t.Fatal(err)
	}
}
