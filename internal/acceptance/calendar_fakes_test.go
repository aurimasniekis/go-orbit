package acceptance_test

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"sync"
	"testing"
)

// ---------- fake CalDAV server ----------

type davReq struct {
	Method, Path, IfMatch, IfNoneMatch, Depth string
	Body                                      string
}

type davObject struct {
	etag string
	body string
}

// fakeCalDAV is a CalDAV server with one user (ann) whose principal is found
// through /.well-known/caldav. Calendars: Personal and Work (events) and
// Tasks (VTODO only). PUT and DELETE honour If-Match / If-None-Match.
type fakeCalDAV struct {
	*httptest.Server
	mu       sync.Mutex
	user     string
	pass     string
	objects  map[string]*davObject
	etagN    int
	reqs     []davReq
	fail     map[string][]int // method -> statuses to answer next (before handling)
	missing4 bool             // If-Match on a missing object answers 404 instead of 412
}

const davUser, davPass = "ann", "dav-app-pass-1a2b3c4d"

func newFakeCalDAV(t *testing.T) *fakeCalDAV {
	f := &fakeCalDAV{user: davUser, pass: davPass, objects: map[string]*davObject{}, fail: map[string][]int{}}
	f.Server = httptest.NewServer(http.HandlerFunc(f.serve))
	t.Cleanup(f.Close)
	return f
}

func (f *fakeCalDAV) setPassword(p string) { f.mu.Lock(); f.pass = p; f.mu.Unlock() }

func (f *fakeCalDAV) failNext(method string, statuses ...int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.fail[method] = append(f.fail[method], statuses...)
}

func (f *fakeCalDAV) requests() []davReq {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Clone(f.reqs)
}

func (f *fakeCalDAV) object(path string) (davObject, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	o, ok := f.objects[path]
	if !ok {
		return davObject{}, false
	}
	return *o, true
}

// touch changes an object as another client would (new ETag).
func (f *fakeCalDAV) touch(path string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if o := f.objects[path]; o != nil {
		f.etagN++
		o.etag = fmt.Sprintf(`"e%d"`, f.etagN)
	}
}

func (f *fakeCalDAV) remove(path string) { f.mu.Lock(); delete(f.objects, path); f.mu.Unlock() }

const davNS = `xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"`

func multistatus(w http.ResponseWriter, responses ...string) {
	w.Header().Set("Content-Type", "application/xml; charset=utf-8")
	w.WriteHeader(http.StatusMultiStatus)
	_, _ = io.WriteString(w, `<?xml version="1.0" encoding="utf-8"?><d:multistatus `+davNS+`>`+strings.Join(responses, "")+`</d:multistatus>`)
}

func davResponse(href, props string) string {
	return `<d:response><d:href>` + href + `</d:href><d:propstat><d:prop>` + props + `</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`
}

func calendarProps(name, comp string) string {
	return `<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>` + name +
		`</d:displayname><c:supported-calendar-component-set><c:comp name="` + comp + `"/></c:supported-calendar-component-set>`
}

func (f *fakeCalDAV) serve(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	f.mu.Lock()
	f.reqs = append(f.reqs, davReq{Method: r.Method, Path: r.URL.Path, IfMatch: r.Header.Get("If-Match"), IfNoneMatch: r.Header.Get("If-None-Match"),
		Depth: r.Header.Get("Depth"), Body: string(body)})
	u, p, ok := r.BasicAuth()
	if !ok || u != f.user || p != f.pass {
		f.mu.Unlock()
		w.Header().Set("WWW-Authenticate", `Basic realm="dav"`)
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	if q := f.fail[r.Method]; len(q) > 0 {
		f.fail[r.Method] = q[1:]
		f.mu.Unlock()
		w.WriteHeader(q[0])
		return
	}
	f.mu.Unlock()
	path := r.URL.Path
	switch {
	case r.Method == "PROPFIND" && path == "/.well-known/caldav":
		http.Redirect(w, r, "/dav/", http.StatusMovedPermanently)
	case r.Method == "PROPFIND" && path == "/dav/":
		multistatus(w, davResponse("/dav/", `<d:current-user-principal><d:href>/dav/principals/ann/</d:href></d:current-user-principal>`))
	case r.Method == "PROPFIND" && path == "/dav/principals/ann/":
		// An absolute href, as iCloud answers.
		multistatus(w, davResponse("/dav/principals/ann/", `<c:calendar-home-set><d:href>`+f.URL+`/dav/calendars/ann/</d:href></c:calendar-home-set>`))
	case r.Method == "PROPFIND" && path == "/dav/calendars/ann/":
		multistatus(w,
			davResponse("/dav/calendars/ann/", `<d:resourcetype><d:collection/></d:resourcetype>`),
			davResponse("/dav/calendars/ann/personal/", calendarProps("Personal", "VEVENT")),
			davResponse("/dav/calendars/ann/work/", calendarProps("Work", "VEVENT")),
			davResponse("/dav/calendars/ann/tasks/", calendarProps("Tasks", "VTODO")))
	case strings.HasPrefix(path, "/dav/calendars/ann/") && strings.HasSuffix(path, ".ics"):
		f.serveObject(w, r, path, string(body))
	default:
		http.NotFound(w, r)
	}
}

func (f *fakeCalDAV) serveObject(w http.ResponseWriter, r *http.Request, path, body string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	o := f.objects[path]
	switch r.Method {
	case "PROPFIND":
		if o == nil {
			http.NotFound(w, r)
			return
		}
		multistatus(w, davResponse(path, `<d:getetag>`+o.etag+`</d:getetag>`))
	case http.MethodPut:
		if r.Header.Get("If-None-Match") == "*" && o != nil {
			w.WriteHeader(http.StatusPreconditionFailed)
			return
		}
		if m := r.Header.Get("If-Match"); m != "" {
			if o == nil {
				if f.missing4 {
					http.NotFound(w, r)
				} else {
					w.WriteHeader(http.StatusPreconditionFailed)
				}
				return
			}
			if m != o.etag {
				w.WriteHeader(http.StatusPreconditionFailed)
				return
			}
		}
		f.etagN++
		status := http.StatusNoContent
		if o == nil {
			status = http.StatusCreated
		}
		f.objects[path] = &davObject{etag: fmt.Sprintf(`"e%d"`, f.etagN), body: body}
		w.Header().Set("ETag", f.objects[path].etag)
		w.WriteHeader(status)
	case http.MethodDelete:
		if o == nil {
			http.NotFound(w, r)
			return
		}
		delete(f.objects, path)
		w.WriteHeader(http.StatusNoContent)
	default:
		w.WriteHeader(http.StatusMethodNotAllowed)
	}
}

// ---------- fake Google OAuth + Calendar API ----------

type googleEventT struct {
	ID          string `json:"id"`
	ICalUID     string `json:"iCalUID"`
	Status      string `json:"status"`
	Summary     string `json:"summary"`
	Description string `json:"description"`
	Location    string `json:"location"`
	Start       struct {
		Date     string `json:"date"`
		DateTime string `json:"dateTime"`
		TimeZone string `json:"timeZone"`
	} `json:"start"`
	End struct {
		Date     string `json:"date"`
		DateTime string `json:"dateTime"`
		TimeZone string `json:"timeZone"`
	} `json:"end"`
	Reminders struct {
		UseDefault bool `json:"useDefault"`
		Overrides  []struct {
			Method  string `json:"method"`
			Minutes int    `json:"minutes"`
		} `json:"overrides"`
	} `json:"reminders"`
	ETag     string `json:"etag"`
	HTMLLink string `json:"htmlLink"`
	deleted  bool
}

type googleCode struct {
	challenge, redirect string
}

// fakeGoogle is Google's OAuth endpoints and the Calendar API for one user
// (ann@example.com). The token endpoint checks the client credentials, the
// redirect URI and the PKCE verifier.
type fakeGoogle struct {
	*httptest.Server
	t            *testing.T
	mu           sync.Mutex
	clientID     string
	clientSecret string
	codes        map[string]googleCode
	access       map[string]bool
	refresh      map[string]bool
	issued       []string // every token issued (access and refresh)
	grants       []string // grant_type of each token request
	revoked      []string
	events       map[string]*googleEventT // calendarID|eventID
	etagN        int
	n            int
	apiReqs      []string // "METHOD path If-Match"
}

const (
	gClientID     = "orbit-test.apps.googleusercontent.com"
	gClientSecret = "GOCSPX-client-secret-9z8y7x"
)

func newFakeGoogle(t *testing.T) *fakeGoogle {
	f := &fakeGoogle{t: t, clientID: gClientID, clientSecret: gClientSecret, codes: map[string]googleCode{}, access: map[string]bool{},
		refresh: map[string]bool{}, events: map[string]*googleEventT{}}
	f.Server = httptest.NewServer(http.HandlerFunc(f.serve))
	t.Cleanup(f.Close)
	return f
}

// approve plays the user consenting on Google's page: it checks the
// authorisation request and returns the code Google would redirect with.
func (f *fakeGoogle) approve(t *testing.T, authURL string) (code, state string) {
	t.Helper()
	u, err := url.Parse(authURL)
	if err != nil || !strings.HasPrefix(authURL, f.URL+"/o/oauth2/v2/auth?") {
		t.Fatalf("authorisation URL %q", authURL)
	}
	q := u.Query()
	if q.Get("client_id") != f.clientID || q.Get("response_type") != "code" || q.Get("code_challenge_method") != "S256" || q.Get("code_challenge") == "" ||
		q.Get("access_type") != "offline" || q.Get("prompt") != "consent" || q.Get("state") == "" ||
		!strings.HasSuffix(q.Get("redirect_uri"), "/api/v1/calendar/google/callback") {
		t.Fatalf("authorisation request %v", q)
	}
	if got := strings.Fields(q.Get("scope")); !slices.Equal(got, []string{"https://www.googleapis.com/auth/calendar.events",
		"https://www.googleapis.com/auth/calendar.calendarlist.readonly"}) {
		t.Fatalf("scopes %v", got)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.n++
	code = fmt.Sprintf("code-%d", f.n)
	f.codes[code] = googleCode{challenge: q.Get("code_challenge"), redirect: q.Get("redirect_uri")}
	return code, q.Get("state")
}

// expireAccessTokens makes every issued access token invalid (401).
func (f *fakeGoogle) expireAccessTokens() { f.mu.Lock(); f.access = map[string]bool{}; f.mu.Unlock() }

func (f *fakeGoogle) snapshot() (grants, revoked, issued, api []string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return slices.Clone(f.grants), slices.Clone(f.revoked), slices.Clone(f.issued), slices.Clone(f.apiReqs)
}

func (f *fakeGoogle) event(cal, id string) (googleEventT, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	e, ok := f.events[cal+"|"+id]
	if !ok || e.deleted {
		return googleEventT{}, false
	}
	return *e, true
}

func (f *fakeGoogle) issue(kind string) string {
	f.n++
	tok := fmt.Sprintf("%s-%d-%x", kind, f.n, sha256.Sum256([]byte(fmt.Sprint(kind, f.n))))[:40]
	f.issued = append(f.issued, tok)
	return tok
}

func writeJSONT(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func (f *fakeGoogle) serve(w http.ResponseWriter, r *http.Request) {
	switch {
	case r.URL.Path == "/token" && r.Method == http.MethodPost:
		f.token(w, r)
	case r.URL.Path == "/revoke" && r.Method == http.MethodPost:
		_ = r.ParseForm()
		f.mu.Lock()
		f.revoked = append(f.revoked, r.PostForm.Get("token"))
		delete(f.refresh, r.PostForm.Get("token"))
		f.mu.Unlock()
		w.WriteHeader(http.StatusOK)
	case strings.HasPrefix(r.URL.Path, "/calendar/v3/"):
		f.api(w, r)
	default:
		http.NotFound(w, r)
	}
}

func (f *fakeGoogle) token(w http.ResponseWriter, r *http.Request) {
	_ = r.ParseForm()
	p := r.PostForm
	f.mu.Lock()
	defer f.mu.Unlock()
	f.grants = append(f.grants, p.Get("grant_type"))
	if p.Get("client_id") != f.clientID || p.Get("client_secret") != f.clientSecret {
		writeJSONT(w, http.StatusUnauthorized, map[string]string{"error": "invalid_client"})
		return
	}
	switch p.Get("grant_type") {
	case "authorization_code":
		c, ok := f.codes[p.Get("code")]
		delete(f.codes, p.Get("code"))
		sum := sha256.Sum256([]byte(p.Get("code_verifier")))
		if !ok || p.Get("redirect_uri") != c.redirect || base64.RawURLEncoding.EncodeToString(sum[:]) != c.challenge {
			writeJSONT(w, http.StatusBadRequest, map[string]string{"error": "invalid_grant"})
			return
		}
		at, rt := f.issue("ya29"), f.issue("1//refresh")
		f.access[at], f.refresh[rt] = true, true
		writeJSONT(w, http.StatusOK, map[string]any{"access_token": at, "refresh_token": rt, "expires_in": 3599, "token_type": "Bearer",
			"scope": "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly"})
	case "refresh_token":
		if !f.refresh[p.Get("refresh_token")] {
			writeJSONT(w, http.StatusBadRequest, map[string]string{"error": "invalid_grant"})
			return
		}
		at := f.issue("ya29")
		f.access[at] = true
		writeJSONT(w, http.StatusOK, map[string]any{"access_token": at, "expires_in": 3599, "token_type": "Bearer"})
	default:
		writeJSONT(w, http.StatusBadRequest, map[string]string{"error": "unsupported_grant_type"})
	}
}

func (f *fakeGoogle) api(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	f.mu.Lock()
	defer f.mu.Unlock()
	f.apiReqs = append(f.apiReqs, r.Method+" "+r.URL.Path+" "+r.Header.Get("If-Match"))
	if !f.access[strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")] {
		writeJSONT(w, http.StatusUnauthorized, map[string]any{"error": map[string]any{"code": 401, "message": "Invalid Credentials"}})
		return
	}
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/calendar/v3/"), "/")
	switch {
	case r.Method == http.MethodGet && r.URL.Path == "/calendar/v3/users/me/calendarList":
		if r.URL.Query().Get("minAccessRole") != "writer" {
			f.t.Errorf("calendarList without minAccessRole=writer")
		}
		writeJSONT(w, http.StatusOK, map[string]any{"items": []map[string]any{
			{"id": "ann@example.com", "summary": "ann@example.com", "primary": true},
			{"id": "family#x@group.calendar.google.com", "summary": "Family"}}})
	case len(parts) >= 3 && parts[0] == "calendars" && parts[2] == "events":
		f.eventsAPI(w, r, parts[1], parts[3:], body)
	default:
		http.NotFound(w, r)
	}
}

func (f *fakeGoogle) eventsAPI(w http.ResponseWriter, r *http.Request, cal string, rest []string, body []byte) {
	store := func(e *googleEventT) {
		f.etagN++
		e.ETag = fmt.Sprintf(`"%d"`, f.etagN)
		e.HTMLLink = "https://calendar.google.com/calendar/event?eid=" + e.ID
		e.deleted = false
		f.events[cal+"|"+e.ID] = e
	}
	switch {
	case r.Method == http.MethodPost && len(rest) == 0:
		var e googleEventT
		if err := json.Unmarshal(body, &e); err != nil || e.ID == "" {
			writeJSONT(w, http.StatusBadRequest, map[string]any{"error": map[string]any{"code": 400}})
			return
		}
		if _, exists := f.events[cal+"|"+e.ID]; exists { // also deleted ones, as Google does
			writeJSONT(w, http.StatusConflict, map[string]any{"error": map[string]any{"code": 409, "message": "The requested identifier already exists."}})
			return
		}
		store(&e)
		writeJSONT(w, http.StatusOK, e)
	case len(rest) == 1:
		cur := f.events[cal+"|"+rest[0]]
		switch r.Method {
		case http.MethodGet:
			if cur == nil || cur.deleted {
				writeJSONT(w, http.StatusNotFound, map[string]any{"error": map[string]any{"code": 404}})
				return
			}
			writeJSONT(w, http.StatusOK, cur)
		case http.MethodPut:
			if cur == nil {
				writeJSONT(w, http.StatusNotFound, map[string]any{"error": map[string]any{"code": 404}})
				return
			}
			if m := r.Header.Get("If-Match"); m != "" && m != cur.ETag {
				writeJSONT(w, http.StatusPreconditionFailed, map[string]any{"error": map[string]any{"code": 412}})
				return
			}
			var e googleEventT
			_ = json.Unmarshal(body, &e)
			e.ID = rest[0]
			store(&e)
			writeJSONT(w, http.StatusOK, e)
		case http.MethodDelete:
			if cur == nil || cur.deleted {
				writeJSONT(w, http.StatusGone, map[string]any{"error": map[string]any{"code": 410}})
				return
			}
			cur.deleted = true
			w.WriteHeader(http.StatusNoContent)
		}
	default:
		http.NotFound(w, r)
	}
}
