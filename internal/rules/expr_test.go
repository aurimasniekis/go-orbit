package rules

import (
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"
)

func env() Env {
	return Env{Subject: "evt.github.pr.review_requested", Tokens: []string{"evt", "github", "pr", "review_requested"},
		Type: "github.pr.review_requested.v1", Source: "pulse-github", ID: "01JEVT", Time: time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC),
		Payload: map[string]any{"pull_request": map[string]any{"title": "Fix it", "html_url": "https://example.test/pr/1", "number": float64(7)},
			"labels": []any{"bug", "Needs Review"}, "big": strings.Repeat("x", 60000)}}
}

func TestCompileAndEval(t *testing.T) {
	for _, tc := range []struct {
		name, src string
		asBool    bool
		want      any
	}{
		{"member", `payload.pull_request.title`, false, "Fix it"},
		{"optional chain", `payload.missing?.x ?? "none"`, false, "none"},
		{"tokens", `tokens[1] == "github" && type endsWith ".v1"`, true, true},
		{"default", `default(payload.nope, "fallback")`, false, "fallback"},
		{"json path", `json(payload, "labels[1]")`, false, "Needs Review"},
		{"json missing", `json(payload, "a.b.c") == nil`, true, true},
		{"slug", `map(payload.labels, slug(#))`, false, []any{"bug", "needs-review"}},
		{"parse unix", `unix(parseTime("2026-12-01T10:00:00Z"))`, false, 1796119200},
		{"parse ms", `formatTime(parseTime(1796119200000), "2006-01-02")`, false, "2026-12-01"},
		{"event time plus duration", `formatTime(time + duration("24h"), "2006-01-02")`, false, "2026-12-02"},
		{"matches literal", `payload.pull_request.title matches "^Fix"`, true, true},
		{"truncate", `truncate("héllo", 2)`, false, "hé"},
		{"number", `int(payload.pull_request.number) + 1`, false, 8},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p, cerr := Compile(tc.src, tc.asBool)
			if cerr != nil {
				t.Fatalf("compile: %v", cerr)
			}
			got, err := p.Eval(env())
			if err != nil {
				t.Fatalf("eval: %v", err)
			}
			if gs, ws := toString(got), toString(tc.want); gs != ws {
				t.Fatalf("got %#v, want %#v", got, tc.want)
			}
		})
	}
}

func toString(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

func TestCompileRejects(t *testing.T) {
	for _, tc := range []struct {
		name, src string
		asBool    bool
		pos       int
		msg       string
	}{
		{"syntax", `payload.title ==`, false, 16, ""},
		{"unknown name", `foo == 1`, true, 0, "unknown name foo"},
		{"not bool", `"x"`, true, 0, "bool"},
		{"now disabled", `now()`, false, 0, "now"},
		{"date disabled", `date("2020-01-01")`, false, 0, "date"},
		{"repeat disabled", `repeat("x", 10)`, false, 0, "repeat"},
		{"regex from data", `subject matches payload.re`, true, 8, "literal"},
		{"bad regex", `subject matches "("`, true, -1, "regexp"},
		{"position after unicode", `"ąčę" + `, false, 8, ""},
		{"too long", strings.Repeat("1+", MaxExprLen), false, -1, "longer"},
		{"too many nodes", strings.Repeat("1+", 300) + "1", false, -1, "nodes"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := Compile(tc.src, tc.asBool)
			if err == nil {
				t.Fatal("accepted")
			}
			if tc.pos >= 0 && err.Position != tc.pos {
				t.Fatalf("position %d, want %d (%s)", err.Position, tc.pos, err.Message)
			}
			if !strings.Contains(err.Message, tc.msg) {
				t.Fatalf("message %q does not mention %q", err.Message, tc.msg)
			}
		})
	}
}

func TestRunawayExpressionIsStopped(t *testing.T) {
	// The memory budget counts loop lengths: a huge range fails at once.
	p, cerr := Compile(`len(map(1..100000000, # * 2))`, false)
	if cerr != nil {
		t.Fatal(cerr)
	}
	if _, err := p.Eval(env()); err == nil || !strings.Contains(err.Error(), "memory budget") {
		t.Fatalf("runaway range not stopped: %v", err)
	}
	// Nested loops within the budget but slow are stopped by the timeout.
	old := EvalTimeout
	EvalTimeout = 5 * time.Millisecond
	t.Cleanup(func() { EvalTimeout = old })
	p, cerr = Compile(`count(1..3000, {lower(payload.big) != ""})`, false)
	if cerr != nil {
		t.Fatal(cerr)
	}
	start := time.Now()
	_, err := p.Eval(env())
	if !errors.Is(err, ErrTimeout) {
		t.Fatalf("slow expression not stopped: %v", err)
	}
	if time.Since(start) > time.Second {
		t.Fatal("timeout did not return promptly")
	}
}

func TestRuntimeErrorHasPosition(t *testing.T) {
	p, cerr := Compile(`"a" + payload.pull_request.missing.x`, false)
	if cerr != nil {
		t.Fatal(cerr)
	}
	_, err := p.Eval(env())
	var ee *ExprError
	if !errors.As(err, &ee) || ee.Position == 0 {
		t.Fatalf("runtime error %v", err)
	}
}

// waitSlotsFree waits until no evaluation holds a slot.
func waitSlotsFree(t *testing.T, within time.Duration) {
	t.Helper()
	deadline := time.Now().Add(within)
	for len(evalSem) > 0 || len(dryRunSem) > 0 {
		if time.Now().After(deadline) {
			t.Fatalf("%d evaluation slots still held after %s", len(evalSem)+len(dryRunSem), within)
		}
		time.Sleep(time.Millisecond)
	}
}

// TestExpressionCPUIsBounded (QRY-04): the review's 90-second expression
// and its variants end in well under a second and give their slot back.
func TestExpressionCPUIsBounded(t *testing.T) {
	big := env()
	big.Payload = strings.Repeat("a", 100_000)
	mid := env()
	mid.Payload = strings.Repeat("a", MaxMatchInput)
	for _, tc := range []struct {
		name, src string
		env       Env
		want      string
	}{
		{"regex over a large payload", `count(1..60000, payload matches "a*b")`, big, "at most 64 KB"},
		{"many iterations", `count(1..60000, true)`, mid, "too much work"},
		{"nested loops", `count(1..200, count(1..200, # > 0) == 200)`, mid, "too much work"},
		{"regex within the input cap", `count(1..9000, payload matches "a*b")`, mid, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p, cerr := Compile(tc.src, false)
			if cerr != nil {
				t.Fatal(cerr)
			}
			start := time.Now()
			_, err := p.Eval(tc.env)
			if err == nil {
				t.Fatal("ran to the end")
			}
			if tc.want != "" && !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("error %v, want %q", err, tc.want)
			}
			if tc.want == "" && !errors.Is(err, ErrTimeout) && !strings.Contains(err.Error(), "too much work") {
				t.Fatalf("error %v", err)
			}
			if took := time.Since(start); took > time.Second {
				t.Fatalf("took %s", took)
			}
			// The evaluation goroutine really ends: the slot comes back
			// within a step of the timeout.
			waitSlotsFree(t, EvalTimeout+500*time.Millisecond)
		})
	}
	// Ordinary loops are unaffected.
	p, _ := Compile(`count(1..5000, # % 2 == 0)`, false)
	if v, err := p.Eval(env()); err != nil || v != 2500 {
		t.Fatalf("ordinary loop: %v %v", v, err)
	}
}

// TestDryRunsHaveTheirOwnSlotsAndBusyIsNotTimeout (QRY-04, QRY-09): with every
// live slot taken a dry run still evaluates, a live evaluation is ErrBusy
// (retried), and the run timeout starts only once a slot is held.
func TestDryRunsHaveTheirOwnSlotsAndBusyIsNotTimeout(t *testing.T) {
	old := EvalTimeout
	EvalTimeout = 400 * time.Millisecond
	t.Cleanup(func() { EvalTimeout = old })
	held := 0 // live slots this test holds; returned however it ends
	var mu sync.Mutex
	t.Cleanup(func() {
		mu.Lock()
		defer mu.Unlock()
		for ; held > 0; held-- {
			<-evalSem
		}
	})
	p, cerr := Compile(`count(1..100, # > 50)`, false)
	if cerr != nil {
		t.Fatal(cerr)
	}
	for range MaxConcurrentEval {
		evalSem <- struct{}{}
		held++
	}
	dry := env()
	dry.dryRun = true
	if v, err := p.Eval(dry); err != nil || v != 50 {
		t.Fatalf("dry run while live slots are full: %v %v", v, err)
	}
	if _, err := p.Eval(env()); !errors.Is(err, ErrBusy) {
		t.Fatalf("full slots: %v, want ErrBusy", err)
	}
	// A slot frees up late in the wait: the run still gets its full
	// budget. Measure a run, then free the slot so late that a timer shared
	// with the wait would leave only half of it.
	slow, cerr := Compile(`count(1..500, payload matches "a*b")`, false)
	if cerr != nil {
		t.Fatal(cerr)
	}
	dry.Payload = strings.Repeat("a", 256)
	start := time.Now()
	if _, err := slow.Eval(dry); err != nil {
		t.Fatalf("calibration: %v", err)
	}
	d := time.Since(start)
	release := EvalTimeout - d/2
	if d > EvalTimeout/2 {
		t.Logf("calibration run took %s; checking only that a late slot is usable", d)
		release = EvalTimeout * 3 / 4
	}
	go func() {
		time.Sleep(release)
		mu.Lock()
		defer mu.Unlock()
		<-evalSem
		held--
	}()
	live := env()
	live.Payload = dry.Payload
	if _, err := slow.Eval(live); err != nil {
		t.Fatalf("evaluation after a late slot (run takes %s): %v", d, err)
	}
}
