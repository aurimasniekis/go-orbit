package telegram

import (
	"strings"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/domain"
)

// A Done button sent before its item became a note says why it is refused.
func TestActionProblemShowsValidation(t *testing.T) {
	err := domain.Invalid("status", "a note cannot be done")
	if got := actionProblem(err); !strings.Contains(got, "a note cannot be done") {
		t.Fatalf("answer %q", got)
	}
}
