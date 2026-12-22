package acceptance_test

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"io"
	"log/slog"
	"math/rand/v2"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	sdk "github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/aurimasniekis/go-orbit/internal/app"
	"github.com/aurimasniekis/go-orbit/internal/apptest"
	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/config"
)

type uploadLink struct {
	ID        string    `json:"upload_id"`
	ItemID    string    `json:"item_id"`
	URL       string    `json:"url"`
	Method    string    `json:"method"`
	ExpiresAt time.Time `json:"expires_at"`
	MaxBytes  int64     `json:"max_bytes"`
	Curl      string    `json:"curl"`
}

// testJPEG encodes a noisy photo-like image; noise keeps it from
// compressing, so w×h controls the size.
func testJPEG(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	r := rand.New(rand.NewPCG(1, 2))
	for x := range w {
		for y := range h {
			img.Set(x, y, color.RGBA{R: uint8(r.IntN(256)), G: uint8(r.IntN(256)), B: uint8(x), A: 255})
		}
	}
	var b bytes.Buffer
	if err := jpeg.Encode(&b, img, &jpeg.Options{Quality: 95}); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

// putLink sends body to an upload link the way curl --upload-file does: a
// PUT with no credentials. A nil length hides the length (chunked).
func putLink(t *testing.T, u string, body []byte, chunked bool, hdr ...string) (int, attachment, string) {
	t.Helper()
	var rd io.Reader = bytes.NewReader(body)
	if chunked {
		rd = io.MultiReader(bytes.NewReader(body))
	}
	req, err := http.NewRequest(http.MethodPut, u, rd)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i+1 < len(hdr); i += 2 {
		req.Header.Set(hdr[i], hdr[i+1])
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	var at attachment
	if resp.StatusCode == 201 {
		if err := json.Unmarshal(b, &at); err != nil {
			t.Fatal(err)
		}
	}
	return resp.StatusCode, at, string(b)
}

func createUpload(t *testing.T, cs *sdk.ClientSession, args map[string]any) uploadLink {
	t.Helper()
	var l uploadLink
	callTool(t, cs, "create_upload", map[string]any{"body": args}, &l)
	return l
}

// toolError calls a tool that must fail and returns its error code.
func toolError(t *testing.T, cs *sdk.ClientSession, name string, args map[string]any) string {
	t.Helper()
	res, err := cs.CallTool(context.Background(), &sdk.CallToolParams{Name: name, Arguments: args})
	if err != nil {
		t.Fatal(err)
	}
	if !res.IsError {
		t.Fatalf("%s succeeded: %s", name, toolText(res))
	}
	m, _ := res.StructuredContent.(map[string]any)
	e, _ := m["error"].(map[string]any)
	code, _ := e["code"].(string)
	return code
}

func attachmentRows(t *testing.T, e *apptest.Env) int {
	t.Helper()
	var n int
	if err := e.App.DB.R.QueryRow(`SELECT count(*) FROM attachments`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func TestUploadLinkAttachesFileWithoutOtherCredentials(t *testing.T) {
	logs := &lockedBuffer{}
	// No redaction in this logger: the token must never be logged at all.
	e := start(t, apptest.WithOptions(func(o *app.Options) {
		o.Log = slog.New(slog.NewJSONHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	}))
	cs := mcpSession(t, e, e.CreateToken("assistant", false, auth.PermItemsRead, auth.PermItemsWrite))
	it := createItem(t, e.Admin, map[string]any{"title": "Fix the bike"})

	tools, err := cs.ListTools(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, tl := range tools.Tools {
		switch tl.Name {
		case "create_upload":
			if !strings.HasPrefix(tl.Description, "[changes data]") || tl.Annotations.ReadOnlyHint {
				t.Errorf("create_upload class: %s", tl.Description)
			}
		case "attach":
			if !strings.Contains(tl.Description, "larger than a few KB") || !strings.Contains(tl.Description, "create_upload") {
				t.Errorf("attach does not point at the upload path: %s", tl.Description)
			}
		}
	}

	photo := testJPEG(t, 900, 700)
	if len(photo) < 500<<10 || len(photo) > 10<<20 {
		t.Fatalf("test photo is %d bytes", len(photo))
	}
	now := e.Clock.Now()
	l := createUpload(t, cs, map[string]any{"item_id": it.ID, "filename": "photo.jpg", "content_type": "image/jpeg", "size": len(photo)})
	tok := l.URL[strings.LastIndex(l.URL, "/")+1:]
	if !strings.HasPrefix(l.URL, e.Cfg.HTTP.PublicURL+"/api/v1/uploads/orb_up_") || len(tok) != len("orb_up_")+43 ||
		!strings.HasPrefix(l.ID, "upl_") || l.ItemID != it.ID || l.Method != "PUT" || l.MaxBytes != int64(len(photo)) ||
		!l.ExpiresAt.Equal(now.Add(15*time.Minute)) {
		t.Fatalf("link %+v", l)
	}
	if want := "curl --fail-with-body --upload-file 'photo.jpg' '" + l.URL + "'"; l.Curl != want {
		t.Fatalf("curl %q, want %q", l.Curl, want)
	}
	// Only the hash is stored.
	var stored int
	if err := e.App.DB.R.QueryRow(`SELECT count(*) FROM upload_links WHERE token_hash = ? OR token_hash LIKE '%' || ? || '%'`, tok, tok[7:]).Scan(&stored); err != nil || stored != 0 {
		t.Fatalf("token stored in clear: %d %v", stored, err)
	}

	st, at, body := putLink(t, l.URL, photo, false)
	if st != 201 || at.ItemID == nil || *at.ItemID != it.ID || at.Filename != "photo.jpg" || at.MimeType != "image/jpeg" || at.Kind != "image" ||
		at.SizeBytes != int64(len(photo)) || at.ThumbURL == nil || at.Meta["width"] != float64(900) {
		t.Fatalf("upload %d %s", st, body)
	}
	// get_item and list_attachments show it; the bytes are the file's.
	var got item
	callTool(t, cs, "get_item", map[string]any{"id": it.ID}, &got)
	if len(got.Attachments) != 1 || got.Attachments[0].ID != at.ID {
		t.Fatalf("get_item attachments %+v", got.Attachments)
	}
	var list struct {
		Items []attachment `json:"items"`
	}
	callTool(t, cs, "list_attachments", map[string]any{"item_id": it.ID}, &list)
	if len(list.Items) != 1 || list.Items[0].Filename != "photo.jpg" || list.Items[0].MimeType != "image/jpeg" || list.Items[0].SizeBytes != int64(len(photo)) {
		t.Fatalf("list_attachments %+v", list.Items)
	}
	if resp, b := fetch(t, e.Admin, at.URL); resp.StatusCode != 200 || !bytes.Equal(b, photo) || resp.Header.Get("Content-Type") != "image/jpeg" {
		t.Fatalf("content %d %s (%d bytes)", resp.StatusCode, resp.Header.Get("Content-Type"), len(b))
	}
	if resp, _ := fetch(t, e.Admin, *at.ThumbURL); resp.StatusCode != 200 {
		t.Fatalf("thumb %d", resp.StatusCode)
	}

	// The upload acted as the MCP token: audited with the token, via mcp.
	var actor, token, via, details string
	if err := e.App.DB.R.QueryRow(`SELECT actor_kind, actor_run, via, details FROM audit_events WHERE action = 'attachment.upload' AND target_id = ?`, at.ID).
		Scan(&actor, &token, &via, &details); err != nil {
		t.Fatal(err)
	}
	if actor != "token" || !strings.HasPrefix(token, "tok_") || via != "mcp" || !strings.Contains(details, l.ID) {
		t.Fatalf("audit actor=%s token=%s via=%s details=%s", actor, token, via, details)
	}

	// Reuse is refused and stores nothing.
	st, _, body = putLink(t, l.URL, photo, false)
	if st != 410 || !strings.Contains(body, "upload_link_used") || attachmentRows(t, e) != 1 {
		t.Fatalf("reuse %d %s", st, body)
	}
	// The token grants nothing else: not a bearer token, not a reader.
	if r := e.WithToken(tok).Do(http.MethodGet, "/items/"+it.ID, nil); r.Status != 401 {
		t.Fatalf("upload token as bearer: %d", r.Status)
	}
	if resp, err := http.Get(l.URL); err != nil || resp.StatusCode == 200 {
		t.Fatalf("GET on the link: %v %v", resp, err)
	} else {
		resp.Body.Close()
	}

	// Without a declared name, the name comes from the URL (curl appends the
	// local file name to a URL ending in /).
	l2 := createUpload(t, cs, map[string]any{"item_id": it.ID})
	if want := "curl --fail-with-body --upload-file './FILE' '" + l2.URL + "/'"; l2.Curl != want || l2.MaxBytes != e.Cfg.Storage.MaxUploadBytes {
		t.Fatalf("curl %q max %d", l2.Curl, l2.MaxBytes)
	}
	st, at2, body := putLink(t, l2.URL+"/notes%20v2.txt", []byte("plain notes\n"), true, "Content-Type", "text/plain")
	if st != 201 || at2.Filename != "notes v2.txt" || at2.MimeType != "text/plain; charset=utf-8" || at2.SizeBytes != 12 {
		t.Fatalf("named by URL %d %s", st, body)
	}

	if out := logs.String(); strings.Contains(out, tok[7:]) || strings.Contains(out, strings.TrimPrefix(l2.URL[strings.LastIndex(l2.URL, "/")+1:], "orb_up_")) {
		t.Fatal("an upload token was logged")
	} else if !strings.Contains(out, "attachments.upload_link_used") {
		t.Fatal("link use not logged at all")
	}
}

func TestUploadLinkRefusals(t *testing.T) {
	e := start(t, apptest.WithConfig(func(c *config.Config) { c.Storage.MaxUploadBytes = 64 << 10 }))
	tokID := e.CreateToken("assistant", false, auth.PermItemsRead, auth.PermItemsWrite)
	cs := mcpSession(t, e, tokID)
	// Tokens are made up front: creating one needs a recent sign-in, and the
	// clock moves on below.
	readOnly := e.CreateToken("reader", false, auth.PermItemsRead)
	shortLived := e.CreateToken("short-lived", false, auth.PermItemsRead, auth.PermItemsWrite)
	it := createItem(t, e.Admin, map[string]any{"title": "Receipts"})
	other := createItem(t, e.Admin, map[string]any{"title": "Other"})
	small := testPNG(t, 40, 30)
	blobs := blobCount(t, e)
	nothingStored := func(what string) {
		t.Helper()
		if n := attachmentRows(t, e); n != 0 {
			t.Fatalf("%s stored %d attachments", what, n)
		}
		if n := blobCount(t, e); n != blobs {
			t.Fatalf("%s left %d blob files (had %d)", what, n, blobs)
		}
	}

	t.Run("expired", func(t *testing.T) {
		l := createUpload(t, cs, map[string]any{"item_id": it.ID})
		e.Clock.Advance(15*time.Minute + time.Second)
		st, _, body := putLink(t, l.URL, small, false)
		if st != 410 || !strings.Contains(body, "upload_link_expired") {
			t.Fatalf("expired %d %s", st, body)
		}
		nothingStored("expired link")
	})
	t.Run("unknown token", func(t *testing.T) {
		for _, u := range []string{"/api/v1/uploads/orb_up_" + strings.Repeat("A", 43), "/api/v1/uploads/nonsense/file.txt"} {
			st, _, body := putLink(t, e.Server.URL+u, small, false)
			if st != 404 || !strings.Contains(body, "upload_link_not_found") {
				t.Fatalf("%s: %d %s", u, st, body)
			}
		}
		nothingStored("unknown token")
	})
	t.Run("oversize", func(t *testing.T) {
		big := bytes.Repeat([]byte("x"), 64<<10+1)
		l := createUpload(t, cs, map[string]any{"item_id": it.ID})
		if st, _, body := putLink(t, l.URL, big, false); st != 413 || !strings.Contains(body, "too_large") {
			t.Fatalf("oversize %d %s", st, body)
		}
		// Without a length the server counts the bytes itself.
		l = createUpload(t, cs, map[string]any{"item_id": it.ID})
		if st, _, body := putLink(t, l.URL, big, true); st != 413 || !strings.Contains(body, "too_large") {
			t.Fatalf("oversize chunked %d %s", st, body)
		}
		// A declared size over the limit is refused up front.
		if code := toolError(t, cs, "create_upload", map[string]any{"body": map[string]any{"item_id": it.ID, "size": 64<<10 + 1}}); code != "too_large" {
			t.Fatalf("declared oversize: %s", code)
		}
		nothingStored("oversize")
	})
	t.Run("size mismatch", func(t *testing.T) {
		for _, chunked := range []bool{false, true} {
			for _, body := range [][]byte{small[:len(small)-1], append(append([]byte{}, small...), 0)} {
				l := createUpload(t, cs, map[string]any{"item_id": it.ID, "size": len(small)})
				if st, _, resp := putLink(t, l.URL, body, chunked); st != 422 || !strings.Contains(resp, "size_mismatch") {
					t.Fatalf("mismatch (chunked %v, %d bytes for %d) %d %s", chunked, len(body), len(small), st, resp)
				}
			}
		}
		nothingStored("size mismatch")
	})
	t.Run("wrong item", func(t *testing.T) {
		if code := toolError(t, cs, "create_upload", map[string]any{"body": map[string]any{"item_id": "itm_01jzzzzzzzzzzzzzzzzzzzzzzz"}}); code != "not_found" {
			t.Fatalf("unknown item: %s", code)
		}
		// Someone else's private item is not visible to this token's user.
		bob := e.NewMember("bob")
		bobs := createItem(t, bob, map[string]any{"title": "Bob's"})
		if code := toolError(t, cs, "create_upload", map[string]any{"body": map[string]any{"item_id": bobs.ID}}); code != "not_found" {
			t.Fatalf("another user's item: %s", code)
		}
		// The link is bound to its item.
		l := createUpload(t, cs, map[string]any{"item_id": it.ID})
		if st, _, body := putLink(t, l.URL+"?item_id="+other.ID, small, false); st != 422 || !strings.Contains(body, "wrong_item") {
			t.Fatalf("other item %d %s", st, body)
		}
		// The item went to the trash after the link was made.
		l = createUpload(t, cs, map[string]any{"item_id": other.ID})
		e.Admin.MustDo(http.MethodDelete, "/items/"+other.ID, nil, 204, nil)
		if st, _, body := putLink(t, l.URL, small, false); st != 404 {
			t.Fatalf("trashed item %d %s", st, body)
		}
		if code := toolError(t, cs, "create_upload", map[string]any{"body": map[string]any{"item_id": other.ID}}); code != "not_found" && code != "item_trashed" {
			t.Fatalf("link for a trashed item: %s", code)
		}
		nothingStored("wrong item")
	})
	t.Run("grants", func(t *testing.T) {
		// A token without items.write cannot create a link.
		ro := mcpSession(t, e, readOnly)
		if code := toolError(t, ro, "create_upload", map[string]any{"body": map[string]any{"item_id": it.ID}}); code != "forbidden" {
			t.Fatalf("read-only token: %s", code)
		}
		// The upload acts as the creating token as it is now: revoked, it fails.
		l := createUpload(t, mcpSession(t, e, shortLived), map[string]any{"item_id": it.ID})
		var shortID string
		if err := e.App.DB.R.QueryRow(`SELECT id FROM auth_api_tokens WHERE name = 'short-lived'`).Scan(&shortID); err != nil {
			t.Fatal(err)
		}
		if err := e.App.Auth.RevokeToken(context.Background(), shortID, ""); err != nil {
			t.Fatal(err)
		}
		if st, _, body := putLink(t, l.URL, small, false); st != 403 || !strings.Contains(body, "upload_link_revoked") {
			t.Fatalf("revoked token %d %s", st, body)
		}
		// Credentials sent with the upload add nothing.
		l = createUpload(t, cs, map[string]any{"item_id": it.ID})
		e.Admin.MustDo(http.MethodDelete, "/items/"+it.ID, nil, 204, nil)
		if st, _, body := putLink(t, l.URL, small, false, "Authorization", "Bearer "+tokID); st != 404 {
			t.Fatalf("upload with a bearer token to a trashed item %d %s", st, body)
		}
		nothingStored("grants")
	})
}

// The upload acts as the OAuth grant or browser session that made the link,
// as it is at the time of the upload.
func TestUploadLinkOtherCredentials(t *testing.T) {
	e := start(t, oauthOn(nil))
	it := createItem(t, e.Admin, map[string]any{"title": "Trip"})
	small := testPNG(t, 40, 30)

	g := connectOAuth(t, e, auth.PermItemsRead, auth.PermItemsWrite)
	cs := mcpSession(t, e, g.access)
	l := createUpload(t, cs, map[string]any{"item_id": it.ID, "filename": "ticket.png"})
	st, at, body := putLink(t, l.URL, small, false)
	if st != 201 || at.Filename != "ticket.png" {
		t.Fatalf("oauth upload %d %s", st, body)
	}
	var token string
	if err := e.App.DB.R.QueryRow(`SELECT actor_run FROM audit_events WHERE action = 'attachment.upload' AND target_id = ?`, at.ID).Scan(&token); err != nil || token != g.grantID {
		t.Fatalf("oauth upload audited as %q %v", token, err)
	}
	l = createUpload(t, cs, map[string]any{"item_id": it.ID})
	e.Admin.MustDo(http.MethodDelete, "/oauth/grants/"+g.grantID, nil, 204, nil)
	if st, _, body := putLink(t, l.URL, small, false); st != 403 || !strings.Contains(body, "upload_link_revoked") {
		t.Fatalf("revoked grant %d %s", st, body)
	}

	// A browser session can make a link too; signing out ends it.
	var sl uploadLink
	e.Admin.MustDo(http.MethodPost, "/attachments/upload-links", map[string]any{"item_id": it.ID}, 201, &sl)
	if st, _, body := putLink(t, sl.URL+"/a.png", small, false); st != 201 {
		t.Fatalf("session upload %d %s", st, body)
	}
	e.Admin.MustDo(http.MethodPost, "/attachments/upload-links", map[string]any{"item_id": it.ID}, 201, &sl)
	e.Admin.MustDo(http.MethodPost, "/auth/sign-out", nil, 204, nil)
	if st, _, body := putLink(t, sl.URL+"/b.png", small, false); st != 403 || !strings.Contains(body, "upload_link_revoked") {
		t.Fatalf("after sign-out %d %s", st, body)
	}
	if n := attachmentRows(t, e); n != 2 {
		t.Fatalf("%d attachments, want 2", n)
	}
}

// A refused request must not get the long upload read deadline: with a short
// read timeout, a trickled chunked body sent to a bogus token is answered or
// cut off within that timeout, not after 15 minutes.
func TestUploadLinkRefusalKeepsReadTimeout(t *testing.T) {
	e := start(t)
	srv := httptest.NewUnstartedServer(e.App.Handler())
	srv.Config.ReadTimeout = time.Second
	srv.Start()
	defer srv.Close()

	conn, err := net.Dial("tcp", srv.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	_, err = conn.Write([]byte("PUT /api/v1/uploads/orb_up_bogus HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n1\r\nx\r\n"))
	if err != nil {
		t.Fatal(err)
	}
	// ...and then nothing: the body never ends.
	start := time.Now()
	_ = conn.SetReadDeadline(start.Add(5 * time.Second))
	resp, err := io.ReadAll(conn)
	if elapsed := time.Since(start); elapsed > 4*time.Second {
		t.Fatalf("connection held for %s (err %v)", elapsed, err)
	}
	if got := string(resp); got != "" && (!strings.Contains(got, " 404 ") || !strings.Contains(strings.ToLower(got), "connection: close")) {
		t.Fatalf("response %q", got)
	}
}

// A valid upload that arrives more slowly than the server's read and write
// timeouts is stored and gets its 201.
func TestUploadLinkSlowUploadGetsResponse(t *testing.T) {
	e := start(t)
	cs := mcpSession(t, e, e.CreateToken("assistant", false, auth.PermItemsRead, auth.PermItemsWrite))
	it := createItem(t, e.Admin, map[string]any{"title": "Slow"})
	l := createUpload(t, cs, map[string]any{"item_id": it.ID})
	u, err := url.Parse(l.URL)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewUnstartedServer(e.App.Handler())
	srv.Config.ReadTimeout = time.Second
	srv.Config.WriteTimeout = 2 * time.Second
	srv.Start()
	defer srv.Close()

	conn, err := net.Dial("tcp", srv.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if _, err = conn.Write([]byte("PUT " + u.EscapedPath() + "/slow.txt HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n")); err != nil {
		t.Fatal(err)
	}
	for range 4 { // about 4s, past both timeouts
		if _, err = conn.Write([]byte("5\r\nhello\r\n")); err != nil {
			t.Fatal(err)
		}
		time.Sleep(time.Second)
	}
	if _, err = conn.Write([]byte("0\r\n\r\n")); err != nil {
		t.Fatal(err)
	}
	_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	resp, err := http.ReadResponse(bufio.NewReader(conn), nil)
	if err != nil {
		t.Fatalf("no response: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 201 {
		t.Fatalf("status %d, want 201", resp.StatusCode)
	}
}

// The file name in the URL is decoded exactly once.
func TestUploadLinkFilenameDecodedOnce(t *testing.T) {
	e := start(t)
	cs := mcpSession(t, e, e.CreateToken("assistant", false, auth.PermItemsRead, auth.PermItemsWrite))
	it := createItem(t, e.Admin, map[string]any{"title": "Names"})
	for _, c := range []struct{ path, want string }{
		{"100%25.txt", "100%.txt"},
		{"50%2520off.txt", "50%20off.txt"},
		{"plain%20name.txt", "plain name.txt"},
		{"caf%C3%A9.txt", "café.txt"},
	} {
		l := createUpload(t, cs, map[string]any{"item_id": it.ID})
		st, at, body := putLink(t, l.URL+"/"+c.path, []byte("hello"), false)
		if st != 201 || at.Filename != c.want {
			t.Errorf("%s: %d name %q, want %q (%s)", c.path, st, at.Filename, c.want, body)
		}
	}
}

// Links are deleted a day after they expire, and not before.
func TestUploadLinksArePurged(t *testing.T) {
	e := start(t)
	cs := mcpSession(t, e, e.CreateToken("assistant", false, auth.PermItemsRead, auth.PermItemsWrite))
	it := createItem(t, e.Admin, map[string]any{"title": "Purge"})
	old := createUpload(t, cs, map[string]any{"item_id": it.ID})
	e.Clock.Advance(25 * time.Hour) // old expired 24h45m ago
	recent := createUpload(t, cs, map[string]any{"item_id": it.ID})
	e.Clock.Advance(time.Hour) // recent expired 45m ago
	if err := e.App.RunJob(context.Background(), "attachments.purge"); err != nil {
		t.Fatal(err)
	}
	has := func(id string) bool {
		var n int
		if err := e.App.DB.R.QueryRow(`SELECT count(*) FROM upload_links WHERE id = ?`, id).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n == 1
	}
	if has(old.ID) || !has(recent.ID) {
		t.Fatalf("old kept=%v recent kept=%v", has(old.ID), has(recent.ID))
	}
}

// A credential that cannot be checked (a read fails for another reason than
// revocation) is a server error, not a revoked link: nothing is stored and the
// link is not used up, so the same request succeeds once the failure clears.
func TestUploadLinkCheckFailureIsNotRevoked(t *testing.T) {
	e := start(t, oauthOn(nil))
	it := createItem(t, e.Admin, map[string]any{"title": "Trip"})
	body := map[string]any{"item_id": it.ID}
	token := mcpSession(t, e, e.CreateToken("agent", false, auth.PermItemsRead, auth.PermItemsWrite))
	app := mcpSession(t, e, connectOAuth(t, e, auth.PermItemsRead, auth.PermItemsWrite).access)
	bySession := func() uploadLink {
		var l uploadLink
		e.Admin.MustDo(http.MethodPost, "/attachments/upload-links", body, 201, &l)
		return l
	}
	exec := func(q string) {
		t.Helper()
		if _, err := e.App.DB.W.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	stored := 0
	for _, c := range []struct {
		name, table string // the table made unreadable while the link is used
		link        func() uploadLink
	}{
		{"token", "auth_api_tokens", func() uploadLink { return createUpload(t, token, body) }},
		{"oauth grant", "auth_oauth_grants", func() uploadLink { return createUpload(t, app, body) }},
		{"oauth user", "users", func() uploadLink { return createUpload(t, app, body) }},
		{"session", "auth_sessions", bySession},
		{"session user", "users", bySession},
	} {
		t.Run(c.name, func(t *testing.T) {
			l := c.link()
			exec("ALTER TABLE " + c.table + " RENAME TO " + c.table + "_away")
			st, _, res := putLink(t, l.URL, testJPEG(t, 40, 30), false)
			exec("ALTER TABLE " + c.table + "_away RENAME TO " + c.table)
			if st != http.StatusInternalServerError || strings.Contains(res, "upload_link_revoked") {
				t.Fatalf("check failure: %d %s", st, res)
			}
			if n := attachmentRows(t, e); n != stored {
				t.Fatalf("%d attachments stored, want %d", n, stored)
			}
			if st, _, res := putLink(t, l.URL, testJPEG(t, 40, 30), false); st != http.StatusCreated {
				t.Fatalf("retry after the failure: %d %s", st, res)
			}
			stored++
		})
	}
}
