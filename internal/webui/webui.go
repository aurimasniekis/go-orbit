// Package webui serves the compiled single-page application embedded in the
// binary. The frontend build (web/) writes its output into internal/webui/dist.
package webui

import (
	"embed"
	"io/fs"
	"net/http"
	"path"
	"strings"
)

//go:embed all:dist
var dist embed.FS

const fallbackHTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Orbit</title></head>
<body style="background:#0F1115;color:#F3F4F6;font-family:system-ui;padding:2rem">
<h1>Orbit</h1><p>The web UI has not been built into this binary. Run <code>make web</code> and rebuild.
The API is available under <code>/api/v1</code>.</p></body></html>`

// revalidated lists files with stable names that browsers must re-check on
// every load: the service worker (so updates are found) and the web app
// manifest.
var revalidated = map[string]string{
	"/sw.js":                "text/javascript; charset=utf-8",
	"/manifest.webmanifest": "application/manifest+json",
}

// Handler serves static assets and falls back to index.html for client-side
// routes. Hashed assets are cached immutably; index.html, the service worker
// and the manifest are never cached without revalidation.
func Handler() http.Handler {
	sub, err := fs.Sub(dist, "dist")
	if err != nil {
		panic(err)
	}
	return newHandler(sub)
}

func newHandler(sub fs.FS) http.Handler {
	index, idxErr := fs.ReadFile(sub, "index.html")
	files := http.FileServer(http.FS(sub))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		p := path.Clean("/" + r.URL.Path)
		if p != "/" && !strings.HasSuffix(p, "/") {
			if st, err := fs.Stat(sub, strings.TrimPrefix(p, "/")); err == nil && !st.IsDir() {
				switch ct, ok := revalidated[p]; {
				case ok:
					w.Header().Set("Content-Type", ct)
					w.Header().Set("Cache-Control", "no-cache")
				case strings.HasPrefix(p, "/assets/"):
					w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
				}
				files.ServeHTTP(w, r)
				return
			}
			if strings.HasPrefix(p, "/assets/") || path.Ext(p) != "" {
				http.NotFound(w, r)
				return
			}
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-cache")
		if idxErr != nil {
			_, _ = w.Write([]byte(fallbackHTML))
			return
		}
		_, _ = w.Write(index)
	})
}
