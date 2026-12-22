//go:build !unix

package store

func lockFile(string) (func() error, error) {
	return func() error { return nil }, nil
}
