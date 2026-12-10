// Package pulsetest runs an embedded NATS server in operator (JWT) mode with
// JetStream, shaped like a Pulse deployment: an EVENTS stream over evt.> and
// client creds tagged with the Pulse client id, with permissions that mirror
// pulsed's grants (publish, subscribe, durable). Adapted from the natstest
// harness of a Pulse listener plugin (pulsed's own harness is internal to
// go-pulse). Tests only; everything runs on loopback.
package pulsetest

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/nats-io/jwt/v2"
	"github.com/nats-io/nats-server/v2/server"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"
	"github.com/nats-io/nkeys"
)

// Stream is the Pulse events stream.
const Stream = "EVENTS"

// Server is a running embedded server.
type Server struct {
	t       testing.TB
	S       *server.Server
	URL     string
	account nkeys.KeyPair
	admin   *nats.Conn
	js      jetstream.JetStream
}

// Start launches the server and creates the EVENTS stream with Pulse's
// two-minute duplicate window.
func Start(t testing.TB) *Server { return StartWithWindow(t, 2*time.Minute) }

// StartWithWindow is Start with another duplicate window: a short one lets a
// test publish the same event id again, as a redelivery.
func StartWithWindow(t testing.TB, duplicates time.Duration) *Server {
	t.Helper()
	op := must(t, nkeys.CreateOperator)
	opPub, _ := op.PublicKey()
	sys := must(t, nkeys.CreateAccount)
	sysPub, _ := sys.PublicKey()
	acc := must(t, nkeys.CreateAccount)
	accPub, _ := acc.PublicKey()

	oc := jwt.NewOperatorClaims(opPub)
	oc.Name = "pulse-test"
	oc.SystemAccount = sysPub
	ojwt, err := oc.Encode(op)
	if err != nil {
		t.Fatal(err)
	}
	opClaims, err := jwt.DecodeOperatorClaims(ojwt)
	if err != nil {
		t.Fatal(err)
	}
	resolver := &server.MemAccResolver{}
	sc := jwt.NewAccountClaims(sysPub)
	sc.Name = "SYS"
	sysJWT, err := sc.Encode(op)
	if err != nil {
		t.Fatal(err)
	}
	ac := jwt.NewAccountClaims(accPub)
	ac.Name = "APP"
	ac.Limits.JetStreamLimits = jwt.JetStreamLimits{MemoryStorage: -1, DiskStorage: -1, Streams: -1, Consumer: -1}
	accJWT, err := ac.Encode(op)
	if err != nil {
		t.Fatal(err)
	}
	_ = resolver.Store(sysPub, sysJWT)
	_ = resolver.Store(accPub, accJWT)

	opts := &server.Options{Host: "127.0.0.1", Port: -1, NoLog: true, NoSigs: true, JetStream: true, StoreDir: filepath.Join(t.TempDir(), "js"),
		TrustedOperators: []*jwt.OperatorClaims{opClaims}, SystemAccount: sysPub, AccountResolver: resolver}
	srv, err := server.NewServer(opts)
	if err != nil {
		t.Fatal(err)
	}
	go srv.Start()
	if !srv.ReadyForConnections(10 * time.Second) {
		t.Fatal("nats server not ready")
	}
	s := &Server{t: t, S: srv, URL: srv.ClientURL(), account: acc}
	t.Cleanup(func() {
		if s.admin != nil {
			s.admin.Close()
		}
		srv.Shutdown()
		srv.WaitForShutdown()
	})
	s.admin = s.Conn(s.Creds("admin0001", jwt.Permissions{Pub: jwt.Permission{Allow: jwt.StringList{">"}}, Sub: jwt.Permission{Allow: jwt.StringList{">"}}}))
	if s.js, err = jetstream.New(s.admin); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := s.js.CreateStream(ctx, jetstream.StreamConfig{Name: Stream, Subjects: []string{"evt.>"}, Duplicates: duplicates,
		AllowDirect: true}); err != nil {
		t.Fatalf("create stream: %v", err)
	}
	return s
}

// JS is an administrator's JetStream context (inspect consumers, publish).
func (s *Server) JS() jetstream.JetStream { return s.js }

// Durable is a durable grant: a consumer name on a filter.
type Durable struct{ Name, Filter string }

// Grants mirror pulsed's grant actions.
type Grants struct {
	Publish  []string
	Durables []Durable
}

// Permissions mirrors pulsed's natsauth.Permissions for publish and durable
// grants on the EVENTS stream.
func Permissions(clientID string, g Grants) jwt.Permissions {
	pub := jwt.StringList{}
	sub := jwt.StringList{"_INBOX_" + clientID + ".>"}
	for _, p := range g.Publish {
		pub.Add(p)
	}
	for _, d := range g.Durables {
		n := clientID + "_" + d.Name
		pub.Add("$JS.API.INFO", "$JS.API.STREAM.INFO."+Stream, "$JS.API.CONSUMER.CREATE."+Stream+"."+n+"."+d.Filter,
			"$JS.API.CONSUMER.INFO."+Stream+"."+n, "$JS.API.CONSUMER.MSG.NEXT."+Stream+"."+n, "$JS.API.CONSUMER.DELETE."+Stream+"."+n,
			"$JS.ACK."+Stream+"."+n+".>", "$JS.FC."+Stream+"."+n+".>")
	}
	if len(pub) == 0 {
		pub.Add("_pulse.no_publish_grants")
	}
	deny := jwt.StringList{"$SYS.>", "$KV.>", "$JS.API.STREAM.CREATE.>", "$JS.API.STREAM.UPDATE.>", "$JS.API.STREAM.DELETE.>",
		"$JS.API.STREAM.PURGE.>", "$JS.API.CONSUMER.DURABLE.CREATE.>", "$JS.API.DIRECT.GET." + Stream, "$O.>"}
	return jwt.Permissions{Pub: jwt.Permission{Allow: pub, Deny: deny}, Sub: jwt.Permission{Allow: sub, Deny: jwt.StringList{"$SYS.>", "$KV.>"}}}
}

// Creds mints .creds content for clientID with the given permissions.
func (s *Server) Creds(clientID string, perms jwt.Permissions) []byte {
	s.t.Helper()
	u := must(s.t, nkeys.CreateUser)
	upub, _ := u.PublicKey()
	uc := jwt.NewUserClaims(upub)
	uc.Name = clientID
	uc.Tags.Add("pulse-client:" + clientID)
	uc.Permissions = perms
	ujwt, err := uc.Encode(s.account)
	if err != nil {
		s.t.Fatal(err)
	}
	seed, _ := u.Seed()
	creds, err := jwt.FormatUserConfig(ujwt, seed)
	if err != nil {
		s.t.Fatal(err)
	}
	return creds
}

// CredsFile writes creds to a 0600 file and returns its path.
func (s *Server) CredsFile(clientID string, g Grants) string {
	s.t.Helper()
	p := filepath.Join(s.t.TempDir(), clientID+".creds")
	if err := os.WriteFile(p, s.Creds(clientID, Permissions(clientID, g)), 0o600); err != nil {
		s.t.Fatal(err)
	}
	return p
}

// Conn connects with creds.
func (s *Server) Conn(creds []byte) *nats.Conn {
	s.t.Helper()
	p := filepath.Join(s.t.TempDir(), "x.creds")
	if err := os.WriteFile(p, creds, 0o600); err != nil {
		s.t.Fatal(err)
	}
	nc, err := nats.Connect(s.URL, nats.UserCredentials(p))
	if err != nil {
		s.t.Fatal(err)
	}
	return nc
}

// Publish stores an event like a Pulse publisher would (envelope headers).
func (s *Server) Publish(subject, id, typ, source string, payload any) {
	s.t.Helper()
	b, err := json.Marshal(payload)
	if err != nil {
		s.t.Fatal(err)
	}
	m := nats.NewMsg(subject)
	m.Data = b
	m.Header.Set("Nats-Msg-Id", id)
	m.Header.Set("ce-type", typ)
	m.Header.Set("ce-source", source)
	m.Header.Set("ce-time", time.Now().UTC().Format(time.RFC3339Nano))
	m.Header.Set("content-type", "application/json")
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if _, err := s.js.PublishMsg(ctx, m); err != nil {
		s.t.Fatal(err)
	}
}

func must(t testing.TB, fn func() (nkeys.KeyPair, error)) nkeys.KeyPair {
	t.Helper()
	kp, err := fn()
	if err != nil {
		t.Fatal(err)
	}
	return kp
}
