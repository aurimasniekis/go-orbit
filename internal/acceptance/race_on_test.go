//go:build race

package acceptance_test

// raceSlowdown scales wall-clock budgets under the race detector. SQLite is
// pure Go (modernc), so -race instruments the whole engine and a query runs
// roughly 30-60x slower than a normal build.
const raceSlowdown = 8
