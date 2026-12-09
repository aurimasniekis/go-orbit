// Package migrations embeds Orbit's forward-only SQL schema migrations.
package migrations

import (
	"embed"
	"io/fs"
)

//go:embed main/*.sql
var mainFS embed.FS

// Main returns the migrations for orbit.db.
func Main() fs.FS { sub, _ := fs.Sub(mainFS, "main"); return sub }
