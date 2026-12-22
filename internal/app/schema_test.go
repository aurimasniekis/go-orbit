package app

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	"github.com/aurimasniekis/go-x/sqlitedb"

	"github.com/aurimasniekis/go-orbit/internal/config"
)

// A start stops when the table of pending sign-ins is not the one go-x reads.
func TestStartVerifiesOIDCStates(t *testing.T) {
	for name, tc := range map[string]struct {
		change string
		want   error
	}{
		"missing column": {"ALTER TABLE auth_oidc_states DROP COLUMN reauth", sqlitedb.ErrSchemaMismatch},
		"missing table":  {"DROP TABLE auth_oidc_states", sqlitedb.ErrTableMissing},
	} {
		t.Run(name, func(t *testing.T) {
			dir := t.TempDir()
			cfg := config.Defaults()
			cfg.Database.Path = filepath.Join(dir, "orbit.db")
			cfg.Storage.Path = filepath.Join(dir, "blobs")
			a, err := New(context.Background(), cfg, Options{})
			if err != nil {
				t.Fatal(err)
			}
			_, err = a.DB.W.ExecContext(context.Background(), tc.change)
			a.Close()
			if err != nil {
				t.Fatal(err)
			}
			if a, err = New(context.Background(), cfg, Options{}); !errors.Is(err, tc.want) {
				if err == nil {
					a.Close()
				}
				t.Fatalf("got %v, want %v", err, tc.want)
			}
		})
	}
}
