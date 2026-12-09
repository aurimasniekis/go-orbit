package main

import (
	"flag"

	"github.com/aurimasniekis/go-orbit/internal/app"
)

// serveFlags registers serve-only flags.
func serveFlags(fs *flag.FlagSet) { serveFlagsAdmin(fs) }

func appOptions(l *loaded) app.Options {
	if breakGlassAdmin != "" {
		l.log.Warn("auth.break_glass", "msg", "password sign-in re-enabled for one administrator; restart without --break-glass-admin once the identity provider is back", "username", breakGlassAdmin)
	}
	return app.Options{Version: version, Log: l.log, BreakGlassAdmin: breakGlassAdmin}
}
