// Package calendar promotes items to calendar events, one way (Orbit to the
// calendar), on CalDAV servers and Google Calendar.
//
// A user connects calendar accounts (CalDAV with an app password, Google with
// OAuth). Promoting an item writes a link row in the item's transaction; the
// sync worker then creates the event, and every later change to the item that
// alters the event (title, notes, times, place, completion, first reminder)
// queues an update, using the same claim, lease and backoff pattern as webhook
// deliveries. Unpromoting or deleting the item deletes the event.
//
// Credentials (CalDAV passwords, Google refresh tokens) are sealed with the
// server's secretbox and only opened by the worker and the account checks.
// Errors stored and returned are short sanitised reasons: never a URL,
// credential, token or response body.
package calendar

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"
)

// Providers.
const (
	ProviderCalDAV = "caldav"
	ProviderGoogle = "google"
)

// Provider is one calendar account's remote API.
type Provider interface {
	// ListCalendars returns the calendars events can be written to.
	ListCalendars(ctx context.Context) ([]Calendar, error)
	// PutEvent creates the event (ref.RemoteID empty) or updates it, and
	// returns its remote id, ETag and web link.
	PutEvent(ctx context.Context, ref Ref, ev Event) (Remote, error)
	// DeleteEvent removes the event; a missing event is not an error.
	DeleteEvent(ctx context.Context, ref Ref) error
}

// Calendar is a remote calendar.
type Calendar struct {
	ID      string `json:"id" doc:"Calendar id: the collection path on a CalDAV server, the calendar id on Google."`
	Name    string `json:"name"`
	Primary bool   `json:"primary,omitempty" doc:"The account's main calendar (Google)."`
}

// Ref names an event: the calendar, the item it was made from and, once it
// exists, its remote id and ETag.
type Ref struct {
	CalendarID string
	ItemID     string
	RemoteID   string
	ETag       string
}

// Remote is a stored event as the provider reports it.
type Remote struct {
	ID      string
	ETag    string
	HTMLURL string
}

// ErrKind classifies provider failures.
type ErrKind int

// Failure kinds.
const (
	// KindTransient failures are retried with backoff (network errors, 5xx, 429).
	KindTransient ErrKind = iota
	// KindAuth means the credentials were refused: the account needs to be
	// reconnected and nothing is retried until it is.
	KindAuth
	// KindPermanent failures are not retried (other 4xx, bad configuration).
	KindPermanent
	// KindBlocked means the network policy refused the destination.
	KindBlocked
)

// Error is a provider failure with a sanitised message.
type Error struct {
	Kind ErrKind
	// Status is the HTTP status, 0 when no response arrived.
	Status int
	// Msg is safe to store and show: never a URL, credential or body.
	Msg        string
	RetryAfter time.Duration
}

func (e *Error) Error() string { return e.Msg }

// errorKind returns the kind of err (transient for unknown errors).
func errorKind(err error) ErrKind {
	var e *Error
	if errors.As(err, &e) {
		return e.Kind
	}
	return KindTransient
}

// safeMessage returns a storable message for err.
func safeMessage(err error) string {
	var e *Error
	if errors.As(err, &e) {
		return e.Msg
	}
	if errors.Is(err, context.DeadlineExceeded) || errors.Is(err, context.Canceled) {
		return "the calendar server did not answer in time"
	}
	return "the calendar server could not be reached"
}

// statusError classifies an HTTP error status from service (a provider name
// for messages).
func statusError(service string, status int, retryAfter time.Duration) *Error {
	e := &Error{Status: status, RetryAfter: retryAfter, Msg: fmt.Sprintf("%s answered HTTP %d", service, status)}
	switch {
	case status == http.StatusUnauthorized:
		e.Kind, e.Msg = KindAuth, service+" refused the credentials (HTTP 401); reconnect the account"
	case status == http.StatusTooManyRequests || status >= 500 || status == http.StatusRequestTimeout:
		e.Kind = KindTransient
	default:
		e.Kind = KindPermanent
	}
	return e
}

// parseRetryAfter reads a Retry-After header in seconds (dates are ignored).
func parseRetryAfter(h http.Header) time.Duration {
	var n int
	if _, err := fmt.Sscanf(h.Get("Retry-After"), "%d", &n); err == nil && n > 0 && n < 24*3600 {
		return time.Duration(n) * time.Second
	}
	return 0
}
