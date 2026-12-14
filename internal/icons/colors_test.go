package icons_test

import (
	"slices"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/domain"
	"github.com/aurimasniekis/go-orbit/internal/icons"
)

// The icon palette is the one label values and avatars use; icons keeps its
// own copy (it imports nothing), so keep the two in step.
func TestColorsMatchDomain(t *testing.T) {
	if !slices.Equal(icons.Colors, domain.Colors) {
		t.Fatalf("icons.Colors = %v, domain.Colors = %v", icons.Colors, domain.Colors)
	}
}
