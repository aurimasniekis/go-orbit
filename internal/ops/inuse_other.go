//go:build !unix

package ops

import "context"

// setAside keeps the database's files as old; see copyAside.
func setAside(ctx context.Context, path, old string) (string, error) {
	return copyAside(ctx, path, old)
}
