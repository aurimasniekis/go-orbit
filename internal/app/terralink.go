package app

import (
	"github.com/go-chi/chi/v5"

	"github.com/aurimasniekis/go-orbit/internal/api"
	"github.com/aurimasniekis/go-orbit/internal/terralink"
)

// wireTerralink mounts the experimental TerraLink Link (terralink.enabled).
// It has no API operations: the protocol is its own, served by the SDK
// gateway behind the API's authentication.
func wireTerralink(a *App, s *Services) error {
	if a == nil {
		return nil
	}
	if s.Labels == nil || s.Views == nil || s.People == nil || s.Pulse == nil {
		return errItemsNotWired("terralink")
	}
	if !a.Cfg.Terralink.Enabled {
		return nil
	}
	f, err := terralink.New(terralink.Handlers{Labels: s.Labels, Views: s.Views, People: s.People, Rules: s.Pulse.Rules})
	if err != nil {
		return err
	}
	h, err := terralink.Handler(f, api.Prefix)
	if err != nil {
		return err
	}
	s.browser = append(s.browser, func(r chi.Router) {
		r.Handle("/terralink/*", h)
		r.Handle("/.well-known/terralink", h)
	})
	a.Log.Info("terralink link enabled", "link", terralink.ID, "version", f.Version(), "digest", f.Digest())
	return nil
}
