// Package blob stores attachment bytes. The Store interface hides where the
// bytes live; Local keeps them on disk under the configured storage path
// (another implementation, such as S3, can be added behind the interface).
package blob

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"hash/fnv"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// ErrNotFound means no blob has the key.
var ErrNotFound = errors.New("blob not found")

// Store keeps immutable blobs by key.
type Store interface {
	// Put writes r under key atomically and returns its size and SHA-256 (hex).
	Put(ctx context.Context, key string, r io.Reader) (size int64, sum string, err error)
	// Open returns the blob for reading; it supports seeking (Range requests).
	Open(ctx context.Context, key string) (io.ReadSeekCloser, error)
	// Delete removes the blob; a missing blob is not an error.
	Delete(ctx context.Context, key string) error
}

var keyRE = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{0,127}$`)

// ValidKey reports whether key is a safe blob key (no path separators).
func ValidKey(key string) bool { return keyRE.MatchString(key) && key != "." && key != ".." }

// Local stores blobs as 0600 files under Dir, spread over 256 subdirectories.
type Local struct{ Dir string }

func (l Local) path(key string) (string, error) {
	if !ValidKey(key) {
		return "", fmt.Errorf("blob: invalid key")
	}
	h := fnv.New32a()
	_, _ = h.Write([]byte(key))
	return filepath.Join(l.Dir, fmt.Sprintf("%02x", h.Sum32()&0xff), key), nil
}

// Put implements Store: it writes to a temporary file in the target directory,
// syncs it and renames it into place, so readers never see a partial blob.
func (l Local) Put(ctx context.Context, key string, r io.Reader) (int64, string, error) {
	p, err := l.path(key)
	if err != nil {
		return 0, "", err
	}
	dir := filepath.Dir(p)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return 0, "", err
	}
	f, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return 0, "", err
	}
	tmp := f.Name()
	ok := false
	defer func() {
		if !ok {
			_ = f.Close()
			_ = os.Remove(tmp)
		}
	}()
	if err := f.Chmod(0o600); err != nil {
		return 0, "", err
	}
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(f, h), ctxReader{ctx, r})
	if err != nil {
		return 0, "", err
	}
	if err := f.Sync(); err != nil {
		return 0, "", err
	}
	if err := f.Close(); err != nil {
		return 0, "", err
	}
	if err := os.Rename(tmp, p); err != nil {
		return 0, "", err
	}
	ok = true
	return n, hex.EncodeToString(h.Sum(nil)), nil
}

// Open implements Store.
func (l Local) Open(_ context.Context, key string) (io.ReadSeekCloser, error) {
	p, err := l.path(key)
	if err != nil {
		return nil, err
	}
	f, err := os.Open(p) //nolint:gosec // path built from a validated key under the storage directory
	if errors.Is(err, os.ErrNotExist) {
		return nil, ErrNotFound
	}
	return f, err
}

// Delete implements Store.
func (l Local) Delete(_ context.Context, key string) error {
	p, err := l.path(key)
	if err != nil {
		return err
	}
	if err := os.Remove(p); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

// Entry is one stored file found by a Lister.
type Entry struct {
	// Key is the blob key; empty for a temporary file a crashed Put left.
	Key     string
	Name    string // file name (the key, or .tmp-…)
	ModTime time.Time
	dir     string
}

// Lister is implemented by stores that can enumerate their files (the
// orphan sweep).
type Lister interface {
	// List calls fn for every stored file, blobs and leftover temporaries.
	List(ctx context.Context, fn func(Entry) error) error
	// Remove deletes a listed file.
	Remove(ctx context.Context, e Entry) error
}

// List implements Lister. A missing storage directory lists nothing.
func (l Local) List(ctx context.Context, fn func(Entry) error) error {
	subs, err := os.ReadDir(l.Dir)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	for _, sd := range subs {
		if !sd.IsDir() || len(sd.Name()) != 2 {
			continue
		}
		dir := filepath.Join(l.Dir, sd.Name())
		files, err := os.ReadDir(dir)
		if err != nil {
			return err
		}
		for _, f := range files {
			if err := ctx.Err(); err != nil {
				return err
			}
			if !f.Type().IsRegular() {
				continue
			}
			info, err := f.Info()
			if errors.Is(err, os.ErrNotExist) {
				continue // removed meanwhile
			}
			if err != nil {
				return err
			}
			e := Entry{Name: f.Name(), ModTime: info.ModTime(), dir: dir}
			switch {
			case strings.HasPrefix(f.Name(), ".tmp-"):
			case ValidKey(f.Name()):
				if p, _ := l.path(f.Name()); p != filepath.Join(dir, f.Name()) {
					continue // not where this store puts that key: not ours
				}
				e.Key = f.Name()
			default:
				continue
			}
			if err := fn(e); err != nil {
				return err
			}
		}
	}
	return nil
}

// Remove implements Lister.
func (l Local) Remove(_ context.Context, e Entry) error {
	if e.dir == "" || filepath.Dir(filepath.Join(e.dir, e.Name)) != e.dir || strings.ContainsAny(e.Name, `/\`) {
		return fmt.Errorf("blob: invalid entry")
	}
	if err := os.Remove(filepath.Join(e.dir, e.Name)); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

// ctxReader stops a copy when the context ends.
type ctxReader struct {
	ctx context.Context
	r   io.Reader
}

func (c ctxReader) Read(p []byte) (int, error) {
	if err := c.ctx.Err(); err != nil {
		return 0, err
	}
	return c.r.Read(p)
}
