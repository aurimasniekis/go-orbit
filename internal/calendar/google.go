package calendar

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"golang.org/x/oauth2"
)

const googleName = "Google Calendar"

// Google OAuth scopes: create and change events, and list calendars. Nothing
// else of the account is readable.
var GoogleScopes = []string{
	"https://www.googleapis.com/auth/calendar.events",
	"https://www.googleapis.com/auth/calendar.calendarlist.readonly",
}

// GoogleConfig is the OAuth client and the endpoints (injectable for tests).
type GoogleConfig struct {
	ClientID     string
	ClientSecret string
	AuthURL      string
	TokenURL     string
	RevokeURL    string
	APIBaseURL   string
	// RedirectURL is <public_url>/api/v1/calendar/google/callback.
	RedirectURL string
}

// Configured reports whether a client id and secret are set.
func (g GoogleConfig) Configured() bool { return g.ClientID != "" && g.ClientSecret != "" }

// String never reveals the client secret.
func (g GoogleConfig) String() string { return "google(" + g.ClientID + ")" }

func (g GoogleConfig) oauth() *oauth2.Config {
	return &oauth2.Config{ClientID: g.ClientID, ClientSecret: g.ClientSecret, RedirectURL: g.RedirectURL, Scopes: GoogleScopes,
		Endpoint: oauth2.Endpoint{AuthURL: g.AuthURL, TokenURL: g.TokenURL, AuthStyle: oauth2.AuthStyleInParams}}
}

// GoogleEventID is the event id Orbit uses for an item: Google ids are
// base32hex (a-v, 0-9), so the item id is hex encoded. A fixed id makes a
// retried create idempotent (Google answers 409 for a second insert).
func GoogleEventID(itemID string) string { return "orbit" + hex.EncodeToString([]byte(itemID)) }

// tokenCache keeps access tokens per account in memory; refresh tokens stay
// sealed in the database.
type tokenCache struct {
	mu sync.Mutex
	m  map[string]*oauth2.Token
}

func (c *tokenCache) get(id string) *oauth2.Token {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.m[id]
}

func (c *tokenCache) put(id string, t *oauth2.Token) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.m == nil {
		c.m = map[string]*oauth2.Token{}
	}
	if t == nil {
		delete(c.m, id)
		return
	}
	c.m[id] = t
}

// Google talks to the Calendar API for one account.
type Google struct {
	cfg       GoogleConfig
	client    *http.Client
	accountID string
	refresh   string
	tokens    *tokenCache
}

// String never reveals tokens.
func (g *Google) String() string { return "google(" + g.accountID + ")" }

// oauthError maps a token endpoint failure: a refused grant means the
// account must be reconnected. The error text (which holds the response
// body) is never used.
func oauthError(ctx context.Context, err error) *Error {
	var re *oauth2.RetrieveError
	if errors.As(err, &re) {
		if re.ErrorCode == "invalid_grant" || re.ErrorCode == "unauthorized_client" || re.ErrorCode == "invalid_client" ||
			(re.Response != nil && (re.Response.StatusCode == http.StatusBadRequest || re.Response.StatusCode == http.StatusUnauthorized)) {
			return &Error{Kind: KindAuth, Msg: "Google refused the stored authorisation; reconnect the account"}
		}
		if re.Response != nil {
			return statusError("the Google token endpoint", re.Response.StatusCode, 0)
		}
	}
	var ue *url.Error
	if errors.As(err, &ue) {
		return transportError(ctx, ue.Err)
	}
	return transportError(ctx, err)
}

func (g *Google) oauthCtx(ctx context.Context) context.Context {
	return context.WithValue(ctx, oauth2.HTTPClient, g.client)
}

// accessToken returns a valid access token, refreshing it when it expired
// (or force is set). oauth2 sets Expiry from the wall clock, so it is
// compared with the wall clock.
func (g *Google) accessToken(ctx context.Context, force bool) (string, error) {
	if t := g.tokens.get(g.accountID); t != nil && !force && t.AccessToken != "" && t.Expiry.After(time.Now().Add(time.Minute)) {
		return t.AccessToken, nil
	}
	t, err := g.cfg.oauth().TokenSource(g.oauthCtx(ctx), &oauth2.Token{RefreshToken: g.refresh}).Token()
	if err != nil {
		g.tokens.put(g.accountID, nil)
		return "", oauthError(ctx, err)
	}
	g.tokens.put(g.accountID, t)
	return t.AccessToken, nil
}

type googleErr struct {
	Error struct {
		Errors []struct {
			Reason string `json:"reason"`
		} `json:"errors"`
	} `json:"error"`
}

// call sends one API request with the account's access token, refreshing
// the token once on 401.
func (g *Google) call(ctx context.Context, method, path string, body any, hdr map[string]string) (int, http.Header, []byte, error) {
	var raw []byte
	if body != nil {
		raw, _ = json.Marshal(body)
	}
	for attempt := range 2 {
		tok, err := g.accessToken(ctx, attempt > 0)
		if err != nil {
			return 0, nil, nil, err
		}
		req, err := http.NewRequestWithContext(ctx, method, strings.TrimRight(g.cfg.APIBaseURL, "/")+path, bytes.NewReader(raw))
		if err != nil {
			return 0, nil, nil, &Error{Kind: KindPermanent, Msg: "the Google API URL is not valid"}
		}
		req.Header.Set("Authorization", "Bearer "+tok)
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		for k, v := range hdr {
			req.Header.Set(k, v)
		}
		resp, err := g.client.Do(req) //nolint:gosec // configured API base URL, checked by the network policy on every dial
		if err != nil {
			return 0, nil, nil, transportError(ctx, err)
		}
		b, _ := io.ReadAll(io.LimitReader(resp.Body, maxDAVBody))
		resp.Body.Close()
		if resp.StatusCode == http.StatusUnauthorized && attempt == 0 {
			continue
		}
		return resp.StatusCode, resp.Header, b, nil
	}
	return http.StatusUnauthorized, nil, nil, nil
}

func (g *Google) statusError(st int, h http.Header, b []byte) *Error {
	e := statusError(googleName, st, parseRetryAfter(h))
	if st == http.StatusForbidden {
		var ge googleErr
		_ = json.Unmarshal(b, &ge)
		for _, x := range ge.Error.Errors {
			if strings.Contains(x.Reason, "RateLimitExceeded") || strings.Contains(x.Reason, "rateLimitExceeded") || x.Reason == "quotaExceeded" {
				e.Kind, e.Msg = KindTransient, "Google Calendar is rate limiting requests (HTTP 403)"
				return e
			}
		}
		e.Msg = "Google refused to change this calendar (HTTP 403); check that you can edit it"
	}
	return e
}

// ListCalendars lists the calendars the account can write to.
func (g *Google) ListCalendars(ctx context.Context) ([]Calendar, error) {
	out := []Calendar{}
	page := ""
	for range 10 {
		q := url.Values{"minAccessRole": {"writer"}, "maxResults": {"250"}}
		if page != "" {
			q.Set("pageToken", page)
		}
		st, h, b, err := g.call(ctx, http.MethodGet, "/users/me/calendarList?"+q.Encode(), nil, nil)
		if err != nil {
			return nil, err
		}
		if st != http.StatusOK {
			return nil, g.statusError(st, h, b)
		}
		var res struct {
			Items []struct {
				ID              string `json:"id"`
				Summary         string `json:"summary"`
				SummaryOverride string `json:"summaryOverride"`
				Primary         bool   `json:"primary"`
			} `json:"items"`
			NextPageToken string `json:"nextPageToken"`
		}
		if err := json.Unmarshal(b, &res); err != nil {
			return nil, &Error{Kind: KindTransient, Msg: "Google Calendar sent an unreadable calendar list"}
		}
		for _, c := range res.Items {
			name := c.SummaryOverride
			if name == "" {
				name = c.Summary
			}
			out = append(out, Calendar{ID: c.ID, Name: name, Primary: c.Primary})
		}
		if page = res.NextPageToken; page == "" {
			break
		}
	}
	return out, nil
}

type googleTime struct {
	Date     string `json:"date,omitempty"`
	DateTime string `json:"dateTime,omitempty"`
	TimeZone string `json:"timeZone,omitempty"`
}

type googleEvent struct {
	ID          string     `json:"id"`
	ICalUID     string     `json:"iCalUID,omitempty"`
	Status      string     `json:"status"`
	Summary     string     `json:"summary"`
	Description string     `json:"description,omitempty"`
	Location    string     `json:"location,omitempty"`
	Start       googleTime `json:"start"`
	End         googleTime `json:"end"`
	Reminders   struct {
		UseDefault bool `json:"useDefault"`
		Overrides  []struct {
			Method  string `json:"method"`
			Minutes int    `json:"minutes"`
		} `json:"overrides,omitempty"`
	} `json:"reminders"`
	Source *struct {
		Title string `json:"title"`
		URL   string `json:"url"`
	} `json:"source,omitempty"`
	ExtendedProperties struct {
		Private map[string]string `json:"private"`
	} `json:"extendedProperties"`
}

func toGoogle(id string, ev Event) googleEvent {
	g := googleEvent{ID: id, ICalUID: ev.UID, Status: "confirmed", Summary: ev.Summary, Description: ev.Description, Location: ev.Location}
	if ev.AllDay {
		end := ev.End
		if end.IsZero() {
			// Google requires an end; the day after Start cannot be written.
			end = ev.Start
		}
		g.Start, g.End = googleTime{Date: ev.Start.Format(time.DateOnly)}, googleTime{Date: end.Format(time.DateOnly)}
	} else {
		g.Start = googleTime{DateTime: ev.Start.UTC().Format(time.RFC3339), TimeZone: ev.TimeZone}
		g.End = googleTime{DateTime: ev.End.UTC().Format(time.RFC3339), TimeZone: ev.TimeZone}
	}
	g.Reminders.UseDefault = true
	if ev.Alarm != nil && *ev.Alarm <= 0 && -*ev.Alarm <= 28*24*time.Hour {
		g.Reminders.UseDefault = false
		g.Reminders.Overrides = append(g.Reminders.Overrides, struct {
			Method  string `json:"method"`
			Minutes int    `json:"minutes"`
		}{"popup", int(-*ev.Alarm / time.Minute)})
	}
	if strings.HasPrefix(ev.URL, "https://") || strings.HasPrefix(ev.URL, "http://") {
		g.Source = &struct {
			Title string `json:"title"`
			URL   string `json:"url"`
		}{"Orbit", ev.URL}
	}
	g.ExtendedProperties.Private = map[string]string{"orbit_item_id": ev.ItemID}
	return g
}

type googleStored struct {
	ID       string `json:"id"`
	ETag     string `json:"etag"`
	HTMLLink string `json:"htmlLink"`
}

func (g *Google) eventsPath(calendarID string) string {
	return "/calendars/" + url.PathEscape(calendarID) + "/events"
}

// PutEvent inserts the event with Orbit's fixed id or updates it with
// If-Match. A 412 refetches the ETag once and retries; an update of an event
// that is gone recreates it; an insert that finds the id taken (a retried
// create, or an event deleted earlier) updates it instead.
func (g *Google) PutEvent(ctx context.Context, ref Ref, ev Event) (Remote, error) {
	id := ref.RemoteID
	if id == "" {
		id = GoogleEventID(ref.ItemID)
	}
	body := toGoogle(id, ev)
	itemPath := g.eventsPath(ref.CalendarID) + "/" + url.PathEscape(id)
	insert := func() (int, http.Header, []byte, error) {
		return g.call(ctx, http.MethodPost, g.eventsPath(ref.CalendarID), body, nil)
	}
	update := func(etag string) (int, http.Header, []byte, error) {
		var hdr map[string]string
		if etag != "" {
			hdr = map[string]string{"If-Match": etag}
		}
		return g.call(ctx, http.MethodPut, itemPath, body, hdr)
	}
	var st int
	var h http.Header
	var b []byte
	var err error
	if ref.RemoteID == "" {
		st, h, b, err = insert()
		if err == nil && st == http.StatusConflict {
			st, h, b, err = update("")
		}
	} else {
		st, h, b, err = update(ref.ETag)
		switch {
		case err != nil:
		case st == http.StatusNotFound || st == http.StatusGone:
			st, h, b, err = insert()
			if err == nil && st == http.StatusConflict {
				st, h, b, err = update("")
			}
		case st == http.StatusPreconditionFailed:
			var cur googleStored
			gs, gh, gb, gerr := g.call(ctx, http.MethodGet, itemPath, nil, nil)
			switch {
			case gerr != nil:
				return Remote{}, gerr
			case gs == http.StatusNotFound || gs == http.StatusGone:
				st, h, b, err = insert()
			case gs != http.StatusOK:
				return Remote{}, g.statusError(gs, gh, gb)
			default:
				_ = json.Unmarshal(gb, &cur)
				st, h, b, err = update(cur.ETag)
			}
		}
	}
	if err != nil {
		return Remote{}, err
	}
	if st != http.StatusOK {
		return Remote{}, g.statusError(st, h, b)
	}
	var out googleStored
	_ = json.Unmarshal(b, &out)
	if out.ID == "" {
		out.ID = id
	}
	return Remote{ID: out.ID, ETag: out.ETag, HTMLURL: out.HTMLLink}, nil
}

// DeleteEvent deletes the event; 404 and 410 count as deleted.
func (g *Google) DeleteEvent(ctx context.Context, ref Ref) error {
	id := ref.RemoteID
	if id == "" {
		id = GoogleEventID(ref.ItemID)
	}
	st, h, b, err := g.call(ctx, http.MethodDelete, g.eventsPath(ref.CalendarID)+"/"+url.PathEscape(id), nil, nil)
	if err != nil {
		return err
	}
	if ok2xx(st) || st == http.StatusNotFound || st == http.StatusGone {
		return nil
	}
	return g.statusError(st, h, b)
}

// revoke revokes a refresh token (best effort, on disconnect).
func revokeGoogle(ctx context.Context, cfg GoogleConfig, hc *http.Client, token string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, cfg.RevokeURL, strings.NewReader(url.Values{"token": {token}}.Encode()))
	if err != nil {
		return &Error{Kind: KindPermanent, Msg: "the revocation URL is not valid"}
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, err := hc.Do(req) //nolint:gosec // configured endpoint, checked by the network policy on every dial
	if err != nil {
		return transportError(ctx, err)
	}
	resp.Body.Close()
	if !ok2xx(resp.StatusCode) && resp.StatusCode != http.StatusBadRequest { // 400: already invalid
		return statusError("the Google revocation endpoint", resp.StatusCode, 0)
	}
	return nil
}
