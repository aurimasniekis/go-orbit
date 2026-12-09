package netpolicy_test

import (
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/platform/netpolicy"
)

func TestCheckAddr(t *testing.T) {
	var p netpolicy.Policy
	for _, s := range []string{"127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.1.1", "0.0.0.0",
		"::1", "fd00:ec2::254", "fe80::1", "::ffff:127.0.0.1", "64:ff9b::a00:1", "2002:c0a8:101::", "224.0.0.1", "::", "fc00::1"} {
		if err := p.CheckAddr(netip.MustParseAddr(s)); !errors.Is(err, netpolicy.ErrDestinationBlocked) {
			t.Errorf("%s allowed", s)
		}
	}
	for _, s := range []string{"1.1.1.1", "93.184.216.34", "2606:4700:4700::1111"} {
		if err := p.CheckAddr(netip.MustParseAddr(s)); err != nil {
			t.Errorf("%s blocked: %v", s, err)
		}
	}
	allow := netpolicy.Policy{AllowedCIDRs: []netip.Prefix{netip.MustParsePrefix("127.0.0.0/8")}}
	if err := allow.CheckAddr(netip.MustParseAddr("127.0.0.1")); err != nil {
		t.Fatal(err)
	}
}

func TestCheckURL(t *testing.T) {
	var p netpolicy.Policy
	for _, s := range []string{"file:///etc/passwd", "ftp://example.com/x", "gopher://x", "http://localhost/", "http://a.localhost/",
		"http://[::1]/", "http://user:pw@example.com/", "http:///nohost", "http://169.254.169.254/latest/meta-data"} {
		u, _ := url.Parse(s)
		if err := p.CheckURL(u); err == nil {
			t.Errorf("%s allowed", s)
		}
	}
}

func TestFetchRefusesLoopbackAndRedirectsToIt(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = io.WriteString(w, "secret") }))
	defer srv.Close()
	var p netpolicy.Policy
	_, err := p.Fetch(t.Context(), p.Client(5*time.Second), srv.URL+"/x", 1024)
	if !errors.Is(err, netpolicy.ErrDestinationBlocked) {
		t.Fatalf("loopback fetched: %v", err)
	}
	// A hostname resolving to loopback is refused at dial time.
	u, _ := url.Parse(srv.URL)
	_, err = p.Fetch(t.Context(), p.Client(5*time.Second), "http://localhost.:"+u.Port()+"/x", 1024)
	if !errors.Is(err, netpolicy.ErrDestinationBlocked) {
		t.Fatalf("name resolving to loopback fetched: %v", err)
	}
}

func TestFetchAllowedWithLimit(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/redirect" {
			http.Redirect(w, r, "/file.txt", http.StatusFound)
			return
		}
		_, _ = io.WriteString(w, strings.Repeat("a", 100))
	}))
	defer srv.Close()
	p := netpolicy.Policy{AllowedCIDRs: []netip.Prefix{netip.MustParsePrefix("127.0.0.0/8")}}
	f, err := p.Fetch(t.Context(), p.Client(5*time.Second), srv.URL+"/redirect", 1000)
	if err != nil {
		t.Fatal(err)
	}
	b, err := io.ReadAll(f.Body)
	f.Body.Close()
	if err != nil || len(b) != 100 || f.Filename != "file.txt" {
		t.Fatalf("%d %v %q", len(b), err, f.Filename)
	}
	f, err = p.Fetch(t.Context(), p.Client(5*time.Second), srv.URL+"/big", 50)
	if err == nil {
		_, err = io.ReadAll(f.Body)
		f.Body.Close()
	}
	if !errors.Is(err, netpolicy.ErrTooLarge) {
		t.Fatalf("limit not enforced: %v", err)
	}
}

func TestLimitReader(t *testing.T) {
	if b, err := io.ReadAll(netpolicy.LimitReader(strings.NewReader("12345"), 5)); err != nil || string(b) != "12345" {
		t.Fatalf("%q %v", b, err)
	}
	if _, err := io.ReadAll(netpolicy.LimitReader(strings.NewReader("123456"), 5)); !errors.Is(err, netpolicy.ErrTooLarge) {
		t.Fatalf("over limit: %v", err)
	}
}

func TestPrivateCIDRsNeverUnblockMetadata(t *testing.T) {
	p := netpolicy.Policy{PrivateCIDRs: []netip.Prefix{netip.MustParsePrefix("192.168.1.0/24"), netip.MustParsePrefix("0.0.0.0/0"),
		netip.MustParsePrefix("::/0")}}
	for _, s := range []string{"192.168.1.20", "10.0.0.5", "127.0.0.1"} {
		if err := p.CheckAddr(netip.MustParseAddr(s)); err != nil {
			t.Errorf("%s blocked: %v", s, err)
		}
	}
	for _, s := range []string{"169.254.169.254", "fd00:ec2::254", "fe80::1", "100.100.100.200", "168.63.129.16", "64:ff9b::a9fe:a9fe"} {
		if err := p.CheckAddr(netip.MustParseAddr(s)); !errors.Is(err, netpolicy.ErrDestinationBlocked) {
			t.Errorf("metadata %s reachable through PrivateCIDRs", s)
		}
	}
	lan := netpolicy.Policy{PrivateCIDRs: []netip.Prefix{netip.MustParsePrefix("192.168.1.0/24")}}
	if err := lan.CheckAddr(netip.MustParseAddr("192.168.2.1")); !errors.Is(err, netpolicy.ErrDestinationBlocked) {
		t.Error("unlisted private range allowed")
	}
}

// TestZonedAddressesBlocked: an IPv6 zone (fe80::1%eth0) must not slip past
// the prefix checks, at URL check and at dial time, whatever is allowed.
func TestZonedAddressesBlocked(t *testing.T) {
	everything := []netip.Prefix{netip.MustParsePrefix("::/0")}
	for _, p := range []netpolicy.Policy{{}, {PrivateCIDRs: everything}, {AllowedCIDRs: everything}} {
		for _, s := range []string{"fe80::1%eth0", "fd00:ec2::254%eth0", "2606:4700:4700::1111%en0", "fe80::1"} {
			if s == "fe80::1" && len(p.AllowedCIDRs) > 0 {
				continue // an explicit AllowedCIDRs entry (tests only) may unblock an unzoned address
			}
			if err := p.CheckAddr(netip.MustParseAddr(s)); !errors.Is(err, netpolicy.ErrDestinationBlocked) {
				t.Errorf("%+v: %s allowed", p, s)
			}
		}
		for _, raw := range []string{"http://[fe80::1%25eth0]/", "http://[fe80::1%25eth0]:8080/x", "https://[fd00:ec2::254%25en0]/"} {
			u, err := url.Parse(raw)
			if err != nil {
				t.Fatal(err)
			}
			if err := p.CheckURL(u); !errors.Is(err, netpolicy.ErrDestinationBlocked) {
				t.Errorf("%+v: %s allowed by CheckURL", p, raw)
			}
		}
		if err := p.Dialer(time.Second).Control("tcp6", "[fe80::1%eth0]:80", nil); !errors.Is(err, netpolicy.ErrDestinationBlocked) {
			t.Errorf("%+v: zoned address dialled: %v", p, err)
		}
	}
	var p netpolicy.Policy
	if _, err := p.Fetch(t.Context(), p.Client(time.Second), "http://[fe80::1%25lo0]:80/", 1024); !errors.Is(err, netpolicy.ErrDestinationBlocked) {
		t.Fatalf("zoned fetch: %v", err)
	}
}
