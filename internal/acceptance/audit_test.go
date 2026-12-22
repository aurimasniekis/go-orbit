package acceptance_test

import (
	"context"
	"errors"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
	"github.com/aurimasniekis/go-orbit/internal/audit"
	"github.com/aurimasniekis/go-orbit/internal/platform/reqmeta"
	"github.com/aurimasniekis/go-orbit/internal/store"
	"github.com/aurimasniekis/go-orbit/internal/store/storetest"
)

type auditEntry struct {
	ID                 string         `json:"id"`
	ActorID            string         `json:"actor_id"`
	ActorKind          string         `json:"actor_kind"`
	TokenID            string         `json:"token_id"`
	Via                string         `json:"via"`
	Action             string         `json:"action"`
	Outcome            string         `json:"outcome"`
	InteractiveSkipped bool           `json:"interactive_skipped"`
	IP                 string         `json:"ip"`
	RequestID          string         `json:"request_id"`
	Details            map[string]any `json:"details"`
}

type auditPage struct {
	Items      []auditEntry `json:"items"`
	NextCursor string       `json:"next_cursor"`
}

// auditChainLength verifies the chain and returns how many entries it has.
func auditChainLength(t *testing.T, e *apptest.Env) int64 {
	t.Helper()
	res, err := e.App.DB.AuditChain().Verify(context.Background())
	if err != nil || !res.OK {
		t.Fatalf("audit chain: %+v %v", res, err)
	}
	return res.Events
}

// TestConcurrentAuditLosesNothing: failed sign-ins and token writes record
// their entries outside a change's transaction, each in its own, so that two
// never take the same place in the chain.
func TestConcurrentAuditLosesNothing(t *testing.T) {
	e := start(t)
	token := e.WithToken(e.CreateToken("bot", false, "items.write"))
	before := auditChainLength(t, e)
	const n = 200
	var wg sync.WaitGroup
	for range n {
		wg.Go(func() {
			r := e.NewBrowser().Do(http.MethodPost, "/auth/sign-in", map[string]string{"username": "admin", "password": "not the password"})
			if r.Status != http.StatusUnauthorized && r.Status != http.StatusTooManyRequests {
				t.Errorf("sign-in: %d %s", r.Status, r.Body)
			}
		})
		wg.Go(func() {
			if r := token.Do(http.MethodPost, "/items", map[string]any{"title": "Buy oat milk"}); r.Status != http.StatusCreated {
				t.Errorf("create: %d %s", r.Status, r.Body)
			}
		})
	}
	wg.Wait()
	for q, want := range map[string]int{
		`action = 'auth.sign_in' AND outcome <> 'success'`:   n,
		`action = 'api.write' AND target_id = 'create-item'`: n,
		`action = 'item.create'`:                             n,
	} {
		var got int
		if err := e.App.DB.R.QueryRow(`SELECT count(*) FROM audit_events WHERE ` + q).Scan(&got); err != nil || got != want {
			t.Errorf("%s: %d entries, want %d (%v)", q, got, want, err)
		}
	}
	if got := auditChainLength(t, e) - before; got != 3*n {
		t.Errorf("%d new entries, want %d", got, 3*n)
	}
}

// TestAuditFollowsItsTransaction: a change rolled back leaves no entry, and
// one repeated because SQLite was busy leaves exactly one.
func TestAuditFollowsItsTransaction(t *testing.T) {
	busy, opt := newBusy()
	e := start(t, opt)
	ctx := context.Background()
	token := e.WithToken(e.CreateToken("bot", false, "items.write"))
	added := func(f func()) int64 {
		t.Helper()
		before := auditChainLength(t, e)
		f()
		return auditChainLength(t, e) - before
	}
	boom := errors.New("boom")
	if n := added(func() {
		err := e.App.DB.Tx(ctx, func(tx *store.Tx) error {
			if err := audit.Record(ctx, tx, e.Clock.Now(), audit.Entry{Action: "test.rollback"}); err != nil {
				return err
			}
			return boom
		})
		if !errors.Is(err, boom) {
			t.Fatal(err)
		}
	}); n != 0 {
		t.Fatalf("a rolled-back change left %d entries", n)
	}
	for _, tc := range []struct {
		name string
		want int64
		run  func()
	}{
		{"failed sign-in", 1, func() {
			e.NewBrowser().MustDo(http.MethodPost, "/auth/sign-in", map[string]string{"username": "admin", "password": "wrong"}, 401, nil)
		}},
		{"token write", 2, func() { token.MustDo(http.MethodPost, "/items", map[string]any{"title": "Bread"}, 201, nil) }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			before := storetest.Records(t, e.App.DB.R)
			// Armed around the write only: Verify reads in a transaction too.
			refused := 0
			n := added(func() {
				busy.Arm(nil)
				tc.run()
				refused = busy.Disarm()
			})
			if int64(refused) < tc.want {
				t.Fatalf("%d commits refused", refused)
			}
			if after := storetest.Records(t, e.App.DB.R); n != tc.want || after[0]-before[0] != tc.want {
				t.Fatalf("%d entries, want %d", n, tc.want)
			}
		})
	}
}

// TestAuditKeepsAnyText: what a client sends ends up in entries as it is; the
// chain must still verify when it is not clean text.
func TestAuditKeepsAnyText(t *testing.T) {
	e := start(t)
	ctx := reqmeta.With(context.Background(), reqmeta.Meta{IP: "not an address", UserAgent: "a\x00b\xff\xfe"})
	if err := e.App.DB.Tx(ctx, func(tx *store.Tx) error {
		return audit.Record(ctx, tx, e.Clock.Now(), audit.Entry{Action: "test.text", TargetKind: "k\x00", TargetID: "id\x00tail\xc3",
			Details: map[string]any{"v": "x\x00y\xff", "big": int64(1)<<62 + 1}})
	}); err != nil {
		t.Fatal(err)
	}
	auditChainLength(t, e)
	var details, target string
	if err := e.App.DB.R.QueryRow(`SELECT details, hex(target_id) FROM audit_events WHERE action = 'test.text'`).Scan(&details, &target); err != nil {
		t.Fatal(err)
	}
	if target != "6964007461696CC3" {
		t.Errorf("target %s", target)
	}
	var page auditPage
	e.Admin.MustDo(http.MethodGet, "/audit?action=test.text", nil, 200, &page)
	if len(page.Items) != 1 || page.Items[0].IP != "" {
		t.Fatalf("%+v (stored details %s)", page.Items, details)
	}
}

func TestListAudit(t *testing.T) {
	e := start(t)
	token := e.WithToken(e.CreateToken("bot", true))
	e.Clock.Advance(1e9)
	token.MustDo(http.MethodPost, "/items", map[string]any{"title": "Bread"}, 201, nil)
	list := func(query string) auditPage {
		t.Helper()
		var p auditPage
		e.Admin.MustDo(http.MethodGet, "/audit"+query, nil, 200, &p)
		return p
	}
	all := list("").Items
	if len(all) < 4 {
		t.Fatalf("%+v", all)
	}
	// Newest first: the token call's own entry follows the change's.
	w := all[0]
	if w.Action != "api.write" || w.ActorKind != "token" || w.TokenID == "" || !w.InteractiveSkipped || w.Via != "http" ||
		w.IP != "127.0.0.1" || w.RequestID == "" || w.Outcome != "success" || w.Details["method"] != "POST" {
		t.Fatalf("token write: %+v", w)
	}
	for _, en := range all {
		if en.InteractiveSkipped != (en.ActorKind == "token") {
			t.Errorf("interactive_skipped of %+v", en)
		}
		if en.Details == nil {
			t.Errorf("no details object: %+v", en)
		}
	}
	var paged []auditEntry
	for cursor := ""; ; {
		p := list("?limit=2&cursor=" + cursor)
		paged = append(paged, p.Items...)
		if cursor = p.NextCursor; cursor == "" {
			break
		}
	}
	ids := func(l []auditEntry) []string {
		var out []string
		for _, en := range l {
			out = append(out, en.ID)
		}
		return out
	}
	// Reading records nothing, so the pages add up to the whole list.
	if !slices.Equal(ids(paged), ids(all)) {
		t.Fatalf("pages %v, list %v", ids(paged), ids(all))
	}
	for query, keep := range map[string]func(auditEntry) bool{
		"?action=token.create":   func(en auditEntry) bool { return en.Action == "token.create" },
		"?action=auth.":          func(en auditEntry) bool { return en.Action == "auth.sign_in" },
		"?action=auth":           func(auditEntry) bool { return false },
		"?action=%25.":           func(auditEntry) bool { return false },
		"?via=cli":               func(en auditEntry) bool { return en.Via == "cli" },
		"?actor_id=" + w.ActorID: func(en auditEntry) bool { return en.ActorID == w.ActorID },
	} {
		var want []string
		for _, en := range all {
			if keep(en) {
				want = append(want, en.ID)
			}
		}
		if got := ids(list(query).Items); !slices.Equal(got, want) {
			t.Errorf("%s: %v, want %v", query, got, want)
		}
	}
	// A cursor from before the chain was an entry ID.
	for _, cursor := range []string{"YzF8YXVkXzAxSkFCQ0RFRkdISktNTlBRUlNUVldYWVo", "nonsense"} {
		e.Admin.MustDo(http.MethodGet, "/audit?cursor="+cursor, nil, 422, nil)
	}
}

// TestAuditListKeepsLargeNumbers: a whole number above 2^53 in an entry's
// details reads back from the listing with the same digits, not rounded.
func TestAuditListKeepsLargeNumbers(t *testing.T) {
	e := start(t)
	const big = int64(1)<<53 + 1
	ctx := context.Background()
	if err := e.App.DB.Tx(ctx, func(tx *store.Tx) error {
		return audit.Record(ctx, tx, e.Clock.Now(), audit.Entry{Action: "test.number", TargetKind: "test", TargetID: "n1",
			Details: map[string]any{"big": big}})
	}); err != nil {
		t.Fatal(err)
	}
	auditChainLength(t, e)
	r := e.Admin.Do(http.MethodGet, "/audit?action=test.number", nil)
	if r.Status != http.StatusOK {
		t.Fatalf("list: %d %s", r.Status, r.Body)
	}
	if !strings.Contains(string(r.Body), `"big":9007199254740993`) {
		t.Fatalf("details lost digits: %s", r.Body)
	}
}
