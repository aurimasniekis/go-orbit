package acceptance_test

import (
	"context"
	"io/fs"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
	"github.com/aurimasniekis/go-orbit/internal/blob"
	"github.com/aurimasniekis/go-orbit/internal/httpapi"
)

// TestInlinePDFHeaders: PDFs render in the browsers' viewers (no CSP
// sandbox) while script stays forbidden; other types keep the sandbox.
func TestInlinePDFHeaders(t *testing.T) {
	e := apptest.Start(t)
	pdf := []byte("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n")
	status, at, body := rawUpload(t, e.Admin, url.Values{"filename": {"Q4 \"report\"\x01/../evil.pdf"}}, "application/pdf", pdf)
	if status != 201 || at.MimeType != "application/pdf" {
		t.Fatalf("upload: %d %s", status, body)
	}
	resp, _ := fetch(t, e.Admin, at.URL)
	h := resp.Header
	csp := h.Get("Content-Security-Policy")
	if strings.Contains(csp, "sandbox") || !strings.Contains(csp, "script-src 'none'") || !strings.Contains(csp, "object-src 'self'") ||
		h.Get("X-Content-Type-Options") != "nosniff" || h.Get("Content-Type") != "application/pdf" || h.Get("X-Frame-Options") != "SAMEORIGIN" {
		t.Fatalf("pdf headers %v", h)
	}
	cd := h.Get("Content-Disposition")
	if !strings.HasPrefix(cd, "inline") || strings.Contains(cd, "/") || strings.Contains(cd, "\x01") || strings.Contains(cd, `\"`) {
		t.Fatalf("disposition %q", cd)
	}
	// A forced download keeps the sandbox.
	resp, _ = fetch(t, e.Admin, at.URL+"?download=1")
	if resp.Header.Get("Content-Security-Policy") != "sandbox" || !strings.HasPrefix(resp.Header.Get("Content-Disposition"), "attachment") {
		t.Fatalf("download headers %v", resp.Header)
	}
	// Images keep CSP sandbox.
	_, img, _ := rawUpload(t, e.Admin, url.Values{"filename": {"a.png"}}, "image/png", testPNG(t, 4, 4))
	if resp, _ = fetch(t, e.Admin, img.URL); resp.Header.Get("Content-Security-Policy") != "sandbox" {
		t.Fatalf("image headers %v", resp.Header)
	}
}

func TestSanitizeFilename(t *testing.T) {
	for in, want := range map[string]string{
		"report.pdf":             "report.pdf",
		"a/b\\c.pdf":             "a_b_c.pdf",
		"x\"y\x00z\n.pdf":        "x_y_z_.pdf",
		"  ..  ":                 "attachment",
		"Žalgiris ataskaita":     "Žalgiris ataskaita",
		strings.Repeat("a", 300): strings.Repeat("a", 200),
	} {
		if got := httpapi.SanitizeFilename(in); got != want {
			t.Errorf("%q: got %q, want %q", in, got, want)
		}
	}
}

// TestBlobOrphanSweep: files without an attachment row older than a day are
// reported (dry run) and removed; referenced and recent files stay.
func TestBlobOrphanSweep(t *testing.T) {
	e := apptest.Start(t)
	_, at, _ := rawUpload(t, e.Admin, url.Values{"filename": {"keep.png"}}, "image/png", testPNG(t, 4, 4))
	store := blob.Local{Dir: e.Cfg.Storage.Path}
	ctx := context.Background()
	for _, k := range []string{"att_crashorphan", "att_freshorphan"} {
		if _, _, err := store.Put(ctx, k, strings.NewReader("bytes")); err != nil {
			t.Fatal(err)
		}
	}
	tmp := filepath.Join(e.Cfg.Storage.Path, "00", ".tmp-12345")
	if err := os.MkdirAll(filepath.Dir(tmp), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(tmp, []byte("partial"), 0o600); err != nil {
		t.Fatal(err)
	}
	// Age every file by two days except the fresh orphan (one hour).
	now := e.Clock.Now()
	_ = filepath.WalkDir(e.Cfg.Storage.Path, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		age := 48 * time.Hour
		if d.Name() == "att_freshorphan" {
			age = time.Hour
		}
		return os.Chtimes(p, now.Add(-age), now.Add(-age))
	})

	before := blobCount(t, e)
	res, err := e.App.Svc.Attachments.SweepOrphans(ctx, true)
	if err != nil {
		t.Fatal(err)
	}
	slices.Sort(res.Orphans)
	if !slices.Equal(res.Orphans, []string{".tmp-12345", "att_crashorphan"}) || res.Removed != 0 || res.Scanned != before {
		t.Fatalf("dry run %+v (files %d)", res, before)
	}
	if blobCount(t, e) != before {
		t.Fatal("the dry run removed files")
	}
	runJob(t, e, "attachments.sweep")
	if got := blobCount(t, e); got != before-2 {
		t.Fatalf("%d files after the sweep, want %d", got, before-2)
	}
	if _, err := store.Open(ctx, "att_freshorphan"); err != nil {
		t.Fatal("a recent file was removed")
	}
	if resp, _ := fetch(t, e.Admin, at.URL); resp.StatusCode != http.StatusOK {
		t.Fatalf("referenced blob removed: %d", resp.StatusCode)
	}
}
