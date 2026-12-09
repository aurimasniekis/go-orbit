package app

import (
	"fmt"
	"path/filepath"

	"github.com/aurimasniekis/go-orbit/internal/platform/secretbox"
)

// SecretKeyFile is the generated key's file name, beside the database.
const SecretKeyFile = "orbit.secret-key"

// SecretBox returns the box that seals secrets stored in the database. The
// key is secrets.key (environment or secrets.key_file); without one, a key is
// generated on first start in SecretKeyFile beside the database (0600) and
// reused afterwards. Every call returns a box with the same key.
func (a *App) SecretBox() (*secretbox.Box, error) {
	if k := a.Cfg.Secrets.Key; k != "" {
		key, err := secretbox.ParseKey(k)
		if err != nil {
			return nil, fmt.Errorf("secrets.key: %w", err)
		}
		return secretbox.New(key)
	}
	path := filepath.Join(filepath.Dir(a.Cfg.Database.Path), SecretKeyFile)
	key, created, err := secretbox.LoadOrCreate(path)
	if err != nil {
		return nil, err
	}
	if created {
		a.Log.Warn("secrets.key_generated", "path", path,
			"hint", "back this file up with the database; without it webhook secrets cannot be read. Set secrets.key or secrets.key_file to manage it yourself")
	}
	return secretbox.New(key)
}
