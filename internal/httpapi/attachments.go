package httpapi

import (
	"context"
	"encoding/json"
	"mime"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"

	"github.com/aurimasniekis/go-orbit/internal/api"
	"github.com/aurimasniekis/go-orbit/internal/attachments"
	"github.com/aurimasniekis/go-orbit/internal/auth"
)

// Attachments exposes uploads and file serving.
type Attachments struct {
	Svc *attachments.Service
}

type attachmentOut struct {
	ETag string `header:"ETag"`
	Body *attachments.Attachment
}

func attachmentResult(at *attachments.Attachment, err error) (*attachmentOut, error) {
	if err != nil {
		return nil, err
	}
	return &attachmentOut{ETag: api.ETag(at.Revision), Body: at}, nil
}

// MaxJSONUploadBody bounds the JSON body of upload-attachment (base64 of
// attachments.MaxInlineBytes plus room for the other fields).
const MaxJSONUploadBody = attachments.MaxInlineBytes*4/3 + 64<<10

// Register adds the JSON attachment operations.
func (h *Attachments) Register(a *api.API) {
	tags := []string{"Attachments"}
	type uploadIn struct{ Body attachments.AttachmentUpload }
	api.Register(a, api.Op{ID: "upload-attachment", Method: http.MethodPost, Path: "/attachments/upload", Summary: "Attach a file",
		Description: "Stores a file sent as base64 (content_base64) or fetched from a public URL (url), and attaches it to item_id when given. " +
			"Without item_id the upload waits to be linked through attachment_ids on create-item or capture, and is deleted after 24 hours " +
			"if never linked. The type is sniffed from the content; images get a thumbnail. Up to 25 MiB.",
		Tags: tags, Permission: auth.PermItemsWrite, Status: http.StatusCreated, MCP: api.MCPWrite, MCPName: "attach", MaxBodyBytes: MaxJSONUploadBody},
		func(ctx context.Context, in *uploadIn) (*attachmentOut, error) {
			return attachmentResult(h.Svc.UploadJSON(ctx, in.Body))
		})
	type listIn struct {
		ItemID string `query:"item_id" maxLength:"64" doc:"Item whose attachments to list; omit for your uploads not yet linked to an item."`
	}
	api.Register(a, api.Op{ID: "list-attachments", Method: http.MethodGet, Path: "/attachments", Summary: "List attachments",
		Description: "Lists an item's attachments, or your unlinked uploads when item_id is omitted.",
		Tags:        tags, Permission: auth.PermItemsRead, MCP: api.MCPRead},
		func(ctx context.Context, in *listIn) (*itemsBody[attachments.Attachment], error) {
			return wrap(h.Svc.List(ctx, in.ItemID))
		})
	type attPath struct {
		ID string `path:"id" maxLength:"64" doc:"Attachment id (att_…)."`
	}
	api.Register(a, api.Op{ID: "get-attachment", Method: http.MethodGet, Path: "/attachments/{id}", Summary: "Get attachment metadata",
		Description: "Returns the file's kind, name, sniffed MIME type, size, SHA-256, metadata and content/thumbnail URLs.",
		Tags:        tags, Permission: auth.PermItemsRead, MCP: api.MCPRead},
		func(ctx context.Context, in *attPath) (*attachmentOut, error) {
			return attachmentResult(h.Svc.Get(ctx, in.ID))
		})
	type metaIn struct {
		ID string `path:"id" maxLength:"64" doc:"Attachment id."`
		api.IfMatch
		Body struct {
			Meta map[string]any `json:"meta" doc:"Keys to merge; null removes a key. Known keys: width, height, duration_sec (numbers), waveform (up to 1024 numbers 0..1)."`
		}
	}
	api.Register(a, api.Op{ID: "update-attachment-meta", Method: http.MethodPatch, Path: "/attachments/{id}", Summary: "Update attachment metadata",
		Description: "Merges metadata such as audio duration and waveform into the attachment. The file itself never changes.",
		Tags:        tags, Permission: auth.PermItemsWrite, MCP: api.MCPWrite},
		func(ctx context.Context, in *metaIn) (*attachmentOut, error) {
			rev, err := in.Revision(true)
			if err != nil {
				return nil, err
			}
			return attachmentResult(h.Svc.UpdateMeta(ctx, in.ID, rev, in.Body.Meta))
		})
	type deleteIn struct {
		ID string `path:"id" maxLength:"64" doc:"Attachment id."`
		api.IfMatch
	}
	api.Register(a, api.Op{ID: "delete-attachment", Method: http.MethodDelete, Path: "/attachments/{id}", Summary: "Delete an attachment",
		Description: "Removes the file from its item and deletes its bytes.", Tags: tags, Permission: auth.PermItemsWrite,
		Status: http.StatusNoContent, MCP: api.MCPDestructive},
		func(ctx context.Context, in *deleteIn) (*struct{}, error) {
			rev, err := in.Revision(false)
			if err != nil {
				return nil, err
			}
			return nil, h.Svc.Delete(ctx, in.ID, rev)
		})
}

// MountBrowserRoutes adds the raw-body upload and the content and thumbnail
// routes (bytes, not JSON operations).
func (h *Attachments) MountBrowserRoutes(r chi.Router) {
	r.Post("/attachments", h.upload)
	r.Get("/attachments/{id}/content", func(w http.ResponseWriter, r *http.Request) { h.serve(w, r, false) })
	r.Get("/attachments/{id}/thumb", func(w http.ResponseWriter, r *http.Request) { h.serve(w, r, true) })
}

// guard applies the same checks as API operations to a plain handler:
// authentication, sign-in limits, CSRF for unsafe browser requests and the
// permission.
func guard(w http.ResponseWriter, r *http.Request, perm auth.Permission) (*auth.Principal, bool) {
	p := auth.FromContext(r.Context())
	fail := func(e *api.Error) (*auth.Principal, bool) { api.WriteError(w, r, e); return nil, false }
	switch {
	case !p.Authenticated():
		return fail(api.Unauthorized())
	case p.Limit != auth.LimitNone:
		return fail(api.Errorf(http.StatusForbidden, string(p.Limit), "finish signing in first"))
	case r.Method != http.MethodGet && r.Method != http.MethodHead && p.Kind == auth.KindUser && !p.CSRFChecked:
		if p.CSRFOrigin != "" {
			return fail(api.Errorf(http.StatusForbidden, "origin_mismatch", "this page is open at "+p.CSRFOrigin+", but Orbit only accepts changes from its public URL"))
		}
		return fail(api.Errorf(http.StatusForbidden, "csrf_invalid", "your session changed since this page loaded; reload the page and try again"))
	case !p.Can(perm):
		return fail(api.Forbidden("this action needs the " + string(perm) + " permission, which your account or token does not have"))
	}
	return p, true
}

// upload stores a raw request body: POST /attachments?filename=…&item_id=…
// with Content-Type set to the file's type.
func (h *Attachments) upload(w http.ResponseWriter, r *http.Request) {
	if _, ok := guard(w, r, auth.PermItemsWrite); !ok {
		return
	}
	limit := h.Svc.MaxUpload
	if r.ContentLength > limit {
		api.WriteError(w, r, api.FromError(attachments.ErrTooLarge()))
		return
	}
	// Large files on slow links need longer than the server's read timeout.
	_ = http.NewResponseController(w).SetReadDeadline(time.Now().Add(15 * time.Minute))
	q := r.URL.Query()
	at, err := h.Svc.Upload(r.Context(), attachments.UploadInput{ItemID: q.Get("item_id"), Filename: q.Get("filename"),
		Declared: r.Header.Get("Content-Type"), Body: http.MaxBytesReader(w, r.Body, limit)})
	if err != nil {
		api.WriteError(w, r, api.FromError(err))
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("ETag", api.ETag(at.Revision))
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(at)
}

// SanitizeFilename makes a stored file name safe for Content-Disposition:
// control characters, quotes and path separators become _, surrounding dots
// and spaces are trimmed and it is cut to 200 characters ("attachment" when
// nothing is left). Non-ASCII names are kept (mime encodes them per RFC 2231).
func SanitizeFilename(name string) string {
	var b strings.Builder
	n := 0
	for _, r := range name {
		if n == 200 {
			break
		}
		switch {
		case r < 0x20 || r == 0x7f || (r >= 0x80 && r < 0xa0) || r == '"' || r == '/' || r == '\\' || r == utf8.RuneError:
			r = '_'
		}
		b.WriteRune(r)
		n++
	}
	out := strings.Trim(b.String(), " .")
	if out == "" {
		return "attachment"
	}
	return out
}

// serve streams content or a thumbnail with Range support. Content is
// sandboxed (PDFs excepted, see below) and never sniffed; types that are not
// safe to render inline are served as downloads.
func (h *Attachments) serve(w http.ResponseWriter, r *http.Request, thumb bool) {
	if _, ok := guard(w, r, auth.PermItemsRead); !ok {
		return
	}
	c, err := h.Svc.Open(r.Context(), chi.URLParam(r, "id"), thumb)
	if err != nil {
		api.WriteError(w, r, api.FromError(err))
		return
	}
	defer c.Body.Close()
	disp := "inline"
	if r.URL.Query().Get("download") == "1" || !c.InlineSafe {
		disp = "attachment"
	}
	cd := mime.FormatMediaType(disp, map[string]string{"filename": SanitizeFilename(c.Filename)})
	if cd == "" {
		cd = disp
	}
	hdr := w.Header()
	hdr.Set("Content-Type", c.MimeType)
	hdr.Set("Content-Disposition", cd)
	hdr.Set("X-Content-Type-Options", "nosniff")
	if base, _, _ := mime.ParseMediaType(c.MimeType); base == "application/pdf" && disp == "inline" {
		// Chrome's and Safari's built-in PDF viewers do not render a document
		// served with CSP sandbox (plugins and the viewer's embed are disabled
		// in sandboxed documents), and Chrome also refuses when object-src
		// does not allow the PDF's own URL (default-src 'none' would). So PDFs
		// drop the sandbox and allow object-src 'self' only, while script-src
		// 'none' forbids script in the document, form-action and base-uri are
		// locked, and only Orbit itself may frame it. This is safe because the
		// bytes are only ever interpreted as a PDF: the type is sniffed on
		// upload, served exactly, and nosniff stops a browser from treating
		// them as HTML; PDF JavaScript (where a viewer supports it) runs inside
		// the viewer, not with this origin's DOM or cookies.
		hdr.Set("Content-Security-Policy", "script-src 'none'; object-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'")
		hdr.Set("X-Frame-Options", "SAMEORIGIN")
	} else {
		hdr.Set("Content-Security-Policy", "sandbox")
	}
	hdr.Set("Cross-Origin-Resource-Policy", "same-origin")
	hdr.Set("Cache-Control", "private, max-age=86400")
	hdr.Set("ETag", c.ETag)
	http.ServeContent(w, r, "", c.ModTime, c.Body)
}
