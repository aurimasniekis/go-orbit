package acceptance_test

import (
	"sync"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
)

var parallelized sync.Map // *testing.T that already called t.Parallel

// start runs the test in parallel with the others and starts an isolated
// instance (own database, clock and server). Under -race one instance costs
// about a second to start, so a serial package of this size exceeded go
// test's default ten minutes on a four-core runner. Tests with a wall-clock
// budget call apptest.Start directly: they stay serial and run alone, before
// the parallel tests resume. A test may start more than one instance.
func start(t *testing.T, opts ...apptest.Option) *apptest.Env {
	t.Helper()
	if _, again := parallelized.LoadOrStore(t, true); !again {
		t.Parallel()
	}
	return apptest.Start(t, opts...)
}
