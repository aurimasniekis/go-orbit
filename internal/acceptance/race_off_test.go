//go:build !race

package acceptance_test

// raceSlowdown scales wall-clock budgets under the race detector; it is 1
// in a normal build.
const raceSlowdown = 1
