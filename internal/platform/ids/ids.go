// Package ids generates stable, prefixed, lexicographically sortable
// identifiers (prefix + "_" + 26-char lowercase ULID).
package ids

import (
	"crypto/rand"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/oklog/ulid/v2"
)

// Prefixes for every identified entity. Prefixes are part of the public API
// contract and must never change once released.
const (
	User         = "usr"
	Session      = "ses"
	APIToken     = "tok"
	OIDCLink     = "oil"
	Request      = "req"
	Job          = "job"
	Audit        = "aud"
	Event        = "evt"
	Item         = "itm"
	Attachment   = "att"
	LabelKey     = "lbk"
	View         = "viw"
	ViewFolder   = "vfd"
	Reminder     = "rem"
	Person       = "per"
	Rule         = "rul"
	Delivery     = "dlv"
	CalAccount   = "cal"
	PushSub      = "psh"
	TelegramLink = "tgl"
	Setting      = "set"
	Notification = "ntf"
	PulseEvent   = "pev"
	OAuthClient  = "ocl" // OAuth client (dynamic, metadata document or static)
	OAuthGrant   = "oag" // OAuth grant: one connected app
	OAuthToken   = "oat" // OAuth access or refresh token row
	UploadLink   = "upl" // single-use upload link for one file
)

// maxTracked bounds the milliseconds whose newest id is remembered.
const maxTracked = 4096

var (
	mu sync.Mutex
	// last is the newest id issued in each recently used millisecond, so ids
	// of one millisecond increase in creation order process-wide, even when
	// callers interleave times (a frozen clock and the real clock): a single
	// monotonic reader restarts its sequence whenever the time changes.
	last  = map[uint64]ulid.ULID{}
	order []uint64 // milliseconds in first-use order, for eviction
)

// New returns a new identifier with the given prefix.
func New(prefix string) string {
	return NewAt(prefix, time.Now())
}

// NewAt returns a new identifier whose time component is t. Ids with the
// same millisecond are strictly increasing in the order they are created
// (while that millisecond is among the last 4096 used).
func NewAt(prefix string, t time.Time) string {
	ms := ulid.Timestamp(t)
	mu.Lock()
	id, ok := last[ms]
	if ok {
		increment(&id)
	} else {
		if err := id.SetTime(ms); err != nil {
			mu.Unlock()
			panic(err)
		}
		if _, err := rand.Read(id[6:]); err != nil {
			mu.Unlock()
			panic(err)
		}
		id[6] &= 0x7f // headroom: the sequence never overflows
		if len(order) >= maxTracked {
			delete(last, order[0])
			order = order[1:]
		}
		order = append(order, ms)
	}
	last[ms] = id
	mu.Unlock()
	return prefix + "_" + strings.ToLower(id.String())
}

// increment adds a small random step (1..256) to the 80-bit entropy, so the
// next id is larger but not guessable from the previous one by +1.
func increment(id *ulid.ULID) {
	var b [1]byte
	_, _ = rand.Read(b[:])
	carry := uint16(b[0]) + 1
	for i := 15; i >= 6 && carry > 0; i-- {
		sum := uint16(id[i]) + carry
		id[i] = byte(sum)
		carry = sum >> 8
	}
}

// Valid reports whether s is a well-formed identifier with the given prefix.
func Valid(prefix, s string) bool {
	p, rest, ok := strings.Cut(s, "_")
	if !ok || p != prefix || len(rest) != 26 {
		return false
	}
	_, err := ulid.ParseStrict(strings.ToUpper(rest))
	return err == nil
}

// Prefix returns the prefix of an identifier.
func Prefix(s string) string {
	p, _, _ := strings.Cut(s, "_")
	return p
}

// Must validates s against prefix and returns an error describing the problem.
func Must(prefix, s string) error {
	if !Valid(prefix, s) {
		return fmt.Errorf("invalid %s identifier", prefix)
	}
	return nil
}
