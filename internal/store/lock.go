package store

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

// ErrLocked is returned by Lock when another owner holds the database's lock.
var ErrLocked = errors.New("locked by another owner")

// Lock takes the advisory lock that says who owns the database at path: the
// server holds it while it runs, and commands that must not run beside a
// server (restore, migrate) take it first. It never waits. Call release to
// give the lock up; the operating system also drops it when the process exits.
//
// The lock is an exclusive flock(2) on <path>.lock, the convention of go-x
// sqlitedb's WithLock. The file is never removed, so that a second process
// cannot lock a file that is about to disappear. Where flock does not exist
// (Windows) Lock always succeeds.
func Lock(path string) (release func() error, err error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, fmt.Errorf("create data dir: %w", err)
	}
	release, err = lockFile(path + ".lock")
	if errors.Is(err, ErrLocked) {
		return nil, fmt.Errorf("database %s is in use: a running orbit server, or another orbit command, holds %s.lock; "+
			"stop it and try again: %w", path, path, err)
	}
	if err != nil {
		return nil, fmt.Errorf("lock database %s: %w", path, err)
	}
	return release, nil
}
