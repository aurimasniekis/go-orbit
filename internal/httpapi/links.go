package httpapi

import (
	"context"
	"net/http"

	"github.com/aurimasniekis/go-orbit/internal/api"
	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/links"
)

// Links serves link previews.
type Links struct{ Svc *links.Service }

// Register adds the link preview operation.
func (h *Links) Register(a *api.API) {
	type previewIn struct{ Body links.PreviewInput }
	type previewOut struct{ Body *links.Preview }
	api.Register(a, api.Op{ID: "preview-link", Method: http.MethodPost, Path: "/links/preview", Summary: "Preview a link",
		Description: "Returns the title, description, site name, image and icon a web page declares (OpenGraph, Twitter card or <title>). " +
			"Results are cached for 7 days (failures for 1 hour) and then show on every item whose title or notes contain the URL. " +
			"The page is fetched from public addresses only, without cookies or credentials, within 5 seconds and reading at most 1 MiB; " +
			"a failure is a 200 with status \"failed\" and a reason. Fetches (not cache hits) are rate limited per user (links.per_minute).",
		Tags: []string{"Links"}, Permission: auth.PermItemsRead, MCP: api.MCPRead, MCPName: "preview_link"},
		func(ctx context.Context, in *previewIn) (*previewOut, error) {
			p, err := h.Svc.Preview(ctx, in.Body)
			if err != nil {
				return nil, err
			}
			return &previewOut{Body: p}, nil
		})
}
