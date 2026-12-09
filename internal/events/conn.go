package events

import (
	"errors"
	"sync"
	"time"

	"github.com/aurimasniekis/go-pulse/pkg/pulse"
)

// ErrNotConnected is returned while no Pulse connection is available.
var ErrNotConnected = errors.New("not connected to Pulse")

// Conn holds the one Pulse client shared by the outbox publisher and the
// inbound rule consumers. It connects lazily, retries a failed connect at most
// once per RetryEvery, and hands out the same client afterwards: the client
// reconnects by itself after network failures, so callers never open a second
// connection. The creds file is read only by pulse.Connect; its contents never
// reach errors or logs from here.
type Conn struct {
	Opts PulseOptions
	Now  func() time.Time
	// RetryEvery spaces connection attempts after a failure (default 5 s).
	RetryEvery time.Duration
	// Dial replaces ConnectPulse (tests).
	Dial func() (*pulse.Client, error)

	mu      sync.Mutex
	c       *pulse.Client
	lastErr error
	lastAt  time.Time
	nextTry time.Time
	closed  bool
}

func (c *Conn) now() time.Time {
	if c.Now != nil {
		return c.Now()
	}
	return time.Now()
}

// Client returns the connected client, connecting first when needed.
func (c *Conn) Client() (*pulse.Client, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.closed {
		return nil, ErrNotConnected
	}
	if c.c != nil && !c.c.Conn().IsClosed() {
		return c.c, nil
	}
	c.c = nil
	now := c.now()
	if now.Before(c.nextTry) {
		if c.lastErr != nil {
			return nil, c.lastErr
		}
		return nil, ErrNotConnected
	}
	dial := c.Dial
	if dial == nil {
		dial = func() (*pulse.Client, error) { return ConnectPulse(c.Opts) }
	}
	cl, err := dial()
	if err != nil {
		retry := c.RetryEvery
		if retry <= 0 {
			retry = 5 * time.Second
		}
		c.lastErr, c.lastAt, c.nextTry = err, now, now.Add(retry)
		return nil, err
	}
	c.c, c.lastErr = cl, nil
	return cl, nil
}

// Connected reports whether a client exists and its connection is up.
func (c *Conn) Connected() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.c != nil && c.c.Conn().IsConnected()
}

// Report records an error seen while using the connection (publish,
// subscribe), for status pages. A nil error clears nothing.
func (c *Conn) Report(err error) {
	if err == nil {
		return
	}
	c.mu.Lock()
	c.lastErr, c.lastAt = err, c.now()
	c.mu.Unlock()
}

// LastError returns the most recent connection or usage error and when it
// happened (nil when none was seen).
func (c *Conn) LastError() (time.Time, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.lastAt, c.lastErr
}

// Close drains and closes the client; later calls to Client fail.
func (c *Conn) Close() {
	c.mu.Lock()
	cl := c.c
	c.c, c.closed = nil, true
	c.mu.Unlock()
	if cl != nil {
		cl.Close()
	}
}
