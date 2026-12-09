// Package netpolicy guards outbound HTTP requests made on behalf of users
// (attachment URL fetches, link previews, webhook deliveries, CalDAV and push
// endpoints) against
// server-side request forgery.
//
// The policy is enforced at dial time on the resolved IP address, so it also
// covers redirects and DNS rebinding: every connection is checked. Adapted
// from go-harbor-pilot's netpolicy.
package netpolicy

import (
	"context"
	"errors"
	"fmt"
	"io"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"path"
	"strings"
	"syscall"
	"time"
)

// ErrDestinationBlocked is returned when an outbound connection targets an
// address the policy forbids.
var ErrDestinationBlocked = errors.New("destination blocked")

// ErrTooLarge is returned when a response body exceeds the limit.
var ErrTooLarge = errors.New("response body too large")

// Policy controls which resolved destinations a client may connect to. The
// zero value allows public internet destinations only.
type Policy struct {
	// AllowedCIDRs are explicitly authorised prefixes that are otherwise
	// forbidden (tests allow 127.0.0.0/8 this way).
	AllowedCIDRs []netip.Prefix
	// PrivateCIDRs are operator-allowed private ranges (webhooks.allowed_cidrs).
	// Unlike AllowedCIDRs they never unblock link-local or cloud metadata
	// addresses, even when a listed range contains them.
	PrivateCIDRs []netip.Prefix
}

// metadataPrefixes are cloud metadata and host-agent endpoints.
var metadataPrefixes = []netip.Prefix{
	netip.MustParsePrefix("169.254.0.0/16"),
	netip.MustParsePrefix("fe80::/10"),
	netip.MustParsePrefix("100.100.100.200/32"), // Alibaba
	netip.MustParsePrefix("168.63.129.16/32"),   // Azure WireServer
	netip.MustParsePrefix("192.0.0.192/32"),     // Oracle Cloud
	netip.MustParsePrefix("fd00:ec2::254/128"),  // AWS IPv6
}

// IPv6 ranges that embed an IPv4 address the packet may reach.
var (
	nat64      = netip.MustParsePrefix("64:ff9b::/96")
	nat64Local = netip.MustParsePrefix("64:ff9b:1::/48")
	sixToFour  = netip.MustParsePrefix("2002::/16")
	v4Compat   = netip.MustParsePrefix("::/96")
	teredo     = netip.MustParsePrefix("2001::/32")
)

func embeddedV4(ip netip.Addr) (netip.Addr, bool) {
	if !ip.Is6() || ip.Is4In6() {
		return netip.Addr{}, false
	}
	b := ip.As16()
	switch {
	case nat64.Contains(ip), nat64Local.Contains(ip), v4Compat.Contains(ip) && !ip.IsLoopback() && !ip.IsUnspecified():
		return netip.AddrFrom4([4]byte{b[12], b[13], b[14], b[15]}), true
	case sixToFour.Contains(ip):
		return netip.AddrFrom4([4]byte{b[2], b[3], b[4], b[5]}), true
	case teredo.Contains(ip):
		return netip.AddrFrom4([4]byte{^b[12], ^b[13], ^b[14], ^b[15]}), true
	}
	return netip.Addr{}, false
}

var reserved = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("192.0.2.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("198.51.100.0/24"),
	netip.MustParsePrefix("203.0.113.0/24"),
	netip.MustParsePrefix("224.0.0.0/4"),
	netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("100.64.0.0/10"), // carrier-grade NAT
	netip.MustParsePrefix("ff00::/8"),
	netip.MustParsePrefix("::/128"),
	netip.MustParsePrefix("2001:db8::/32"),
}

// CheckAddr reports whether ip may be dialled.
func (p Policy) CheckAddr(ip netip.Addr) error {
	// A zoned address (fe80::1%eth0) names an interface-scoped destination;
	// netip.Prefix.Contains never matches one, so it would slip past every
	// check below. Nothing public carries a zone.
	if ip.Zone() != "" {
		return fmt.Errorf("%w: interface-scoped (zoned) address", ErrDestinationBlocked)
	}
	ip = ip.Unmap()
	for _, pre := range p.AllowedCIDRs {
		if pre.Contains(ip) {
			return nil
		}
	}
	if v4, ok := embeddedV4(ip); ok {
		if err := p.CheckAddr(v4); err != nil {
			return fmt.Errorf("%w (embedded IPv4 address)", err)
		}
	}
	for _, pre := range metadataPrefixes {
		if pre.Contains(ip) {
			return fmt.Errorf("%w: link-local or cloud metadata address", ErrDestinationBlocked)
		}
	}
	for _, pre := range p.PrivateCIDRs {
		if pre.Contains(ip) {
			return nil
		}
	}
	for _, pre := range reserved {
		if pre.Contains(ip) {
			return fmt.Errorf("%w: reserved address", ErrDestinationBlocked)
		}
	}
	if ip.IsLinkLocalUnicast() {
		return fmt.Errorf("%w: link-local or cloud metadata address", ErrDestinationBlocked)
	}
	if ip.IsLoopback() || ip.IsPrivate() || ip.IsUnspecified() || ip.IsLinkLocalMulticast() || ip.IsInterfaceLocalMulticast() || ip.IsMulticast() {
		return fmt.Errorf("%w: private or local address", ErrDestinationBlocked)
	}
	return nil
}

// CheckURL validates the scheme and, for literal IP hosts, the address. Names
// are checked again on every dial.
func (p Policy) CheckURL(u *url.URL) error {
	if u.Scheme != "http" && u.Scheme != "https" {
		return fmt.Errorf("%w: only http and https URLs can be fetched", ErrDestinationBlocked)
	}
	host := u.Hostname()
	if host == "" {
		return fmt.Errorf("%w: the URL has no host", ErrDestinationBlocked)
	}
	if u.User != nil {
		return fmt.Errorf("%w: URLs with credentials are not fetched", ErrDestinationBlocked)
	}
	if strings.Contains(host, "%") {
		return fmt.Errorf("%w: interface-scoped (zoned) address", ErrDestinationBlocked)
	}
	if ip, err := netip.ParseAddr(host); err == nil {
		return p.CheckAddr(ip)
	}
	if strings.EqualFold(host, "localhost") || strings.HasSuffix(strings.ToLower(host), ".localhost") {
		return fmt.Errorf("%w: private or local address", ErrDestinationBlocked)
	}
	return nil
}

// Dialer returns a dialer that checks every resolved address just before
// connecting (covering DNS rebinding and multi-address dials).
func (p Policy) Dialer(timeout time.Duration) *net.Dialer {
	return &net.Dialer{
		Timeout:   timeout,
		KeepAlive: 30 * time.Second,
		Control: func(_, address string, _ syscall.RawConn) error {
			host, _, err := net.SplitHostPort(address)
			if err != nil {
				return fmt.Errorf("%w: invalid address", ErrDestinationBlocked)
			}
			ip, err := netip.ParseAddr(host)
			if err != nil {
				return fmt.Errorf("%w: unresolved address", ErrDestinationBlocked)
			}
			return p.CheckAddr(ip)
		},
	}
}

// MaxRedirects bounds redirect chains.
const MaxRedirects = 5

// Client returns an http.Client that enforces the policy on every dial,
// ignores environment proxies (which would bypass the check), re-checks each
// redirect target and gives up after timeout.
func (p Policy) Client(timeout time.Duration) *http.Client {
	d := p.Dialer(10 * time.Second)
	tr := &http.Transport{
		Proxy:                 nil,
		DialContext:           d.DialContext,
		TLSHandshakeTimeout:   10 * time.Second,
		ResponseHeaderTimeout: 20 * time.Second,
		MaxIdleConns:          8,
		IdleConnTimeout:       30 * time.Second,
		ForceAttemptHTTP2:     true,
	}
	return &http.Client{Transport: tr, Timeout: timeout, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) >= MaxRedirects {
			return fmt.Errorf("%w: too many redirects", ErrDestinationBlocked)
		}
		return p.CheckURL(req.URL)
	}}
}

// Fetched is a fetched response body.
type Fetched struct {
	Body io.ReadCloser
	// ContentType is the declared type (not trusted; callers sniff).
	ContentType string
	// Filename comes from Content-Disposition or the URL path.
	Filename string
}

// Fetch GETs rawURL through the guarded client. The body reader fails with
// ErrTooLarge after maxBytes.
func (p Policy) Fetch(ctx context.Context, client *http.Client, rawURL string, maxBytes int64) (*Fetched, error) {
	u, err := url.Parse(rawURL)
	if err != nil {
		return nil, fmt.Errorf("%w: the URL is not valid", ErrDestinationBlocked)
	}
	if err := p.CheckURL(u); err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Orbit/1 (attachment fetch)")
	resp, err := client.Do(req) //nolint:gosec // destination checked by the policy on every dial
	if err != nil {
		return nil, err
	}
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		resp.Body.Close()
		return nil, fmt.Errorf("the server answered HTTP %d", resp.StatusCode)
	}
	if resp.ContentLength > maxBytes {
		resp.Body.Close()
		return nil, ErrTooLarge
	}
	name := ""
	if _, params, err := mime.ParseMediaType(resp.Header.Get("Content-Disposition")); err == nil {
		name = params["filename"]
	}
	if name == "" {
		name = path.Base(resp.Request.URL.Path)
		if name == "/" || name == "." {
			name = ""
		}
	}
	return &Fetched{Body: &limited{rc: resp.Body, left: maxBytes}, ContentType: resp.Header.Get("Content-Type"), Filename: name}, nil
}

// limited fails once more than left bytes are read.
type limited struct {
	rc   io.ReadCloser
	left int64
}

func (l *limited) Read(b []byte) (int, error) {
	if l.left < 0 {
		return 0, ErrTooLarge
	}
	if int64(len(b)) > l.left+1 {
		b = b[:l.left+1]
	}
	n, err := l.rc.Read(b)
	l.left -= int64(n)
	if l.left < 0 {
		return 0, ErrTooLarge
	}
	return n, err
}

func (l *limited) Close() error { return l.rc.Close() }

// LimitReader wraps r so reading more than n bytes fails with ErrTooLarge.
func LimitReader(r io.Reader, n int64) io.Reader {
	return &limited{rc: io.NopCloser(r), left: n}
}
