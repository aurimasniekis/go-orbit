// Package icons holds the one check every stored icon name goes through.
//
// An icon is empty (the default), a bare lucide name such as "flame", or an
// Iconify name "set:name" such as "tabler:plane". The server never looks the
// icon up: the browser resolves it, so only the shape is validated.
package icons

import "regexp"

// MaxLength is the longest accepted icon value, in bytes.
const MaxLength = 128

// Message is the validation message shared by every field that holds an icon.
const Message = "must be empty, a lucide name (flame) or an Iconify name set:name (tabler:plane): lowercase letters, digits and -, up to 128 characters"

var (
	nameRE = regexp.MustCompile(`^(?:[a-z0-9]+(?:-[a-z0-9]+)*:)?[a-z0-9]+(?:-[a-z0-9]+)*$`)
	// legacyRE is what earlier versions accepted. Values stored under it stay
	// valid, so an update that leaves the icon alone is never rejected.
	legacyRE = regexp.MustCompile(`^[a-z0-9-]{1,64}$`)
)

// ValidName reports whether s is an acceptable icon value: empty, a bare
// name, or "set:name". Existence is not checked.
func ValidName(s string) bool {
	if s == "" {
		return true
	}
	if len(s) > MaxLength {
		return false
	}
	return nameRE.MatchString(s) || legacyRE.MatchString(s)
}
