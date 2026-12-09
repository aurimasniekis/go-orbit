package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/app"
	"github.com/aurimasniekis/go-orbit/internal/attachments"
	"github.com/aurimasniekis/go-orbit/internal/audit"
	"github.com/aurimasniekis/go-orbit/internal/auth"
	"github.com/aurimasniekis/go-orbit/internal/domain"
	"github.com/aurimasniekis/go-orbit/internal/items"
	"github.com/aurimasniekis/go-orbit/internal/labels"
	"github.com/aurimasniekis/go-orbit/internal/people"
	"github.com/aurimasniekis/go-orbit/internal/platform/ids"
	"github.com/aurimasniekis/go-orbit/internal/reminders"
	"github.com/aurimasniekis/go-orbit/internal/rules"
	"github.com/aurimasniekis/go-orbit/internal/views"
	"github.com/aurimasniekis/go-orbit/internal/webhooks"
)

// demoSeedKey marks a finished seed in the settings table. A demo restarted
// on the same data directory keeps its data (deleted items stay deleted);
// remove the directory to seed again with dates relative to the new day.
const demoSeedKey = "demo.seeded"

// seedDemo fills an instance with the data the mockups show: label keys,
// about sixty items across the Inbox (assistant, Telegram and Pulse
// captures), Today, Upcoming and Anytime, a grocery list, a Tokyo trip, a
// moodboard of generated pictures with a voice note, the views that show
// them, a household member, a webhook bot with past deliveries and two
// disabled Pulse rules with event log rows. Dates are relative to the
// instance clock. It is idempotent: every object is looked up before it is
// created, and a finished seed is not repeated.
func seedDemo(ctx context.Context, a *app.App, username string) error {
	var done string
	err := a.DB.R.QueryRowContext(ctx, `SELECT value FROM settings WHERE key = ?`, demoSeedKey).Scan(&done)
	if err == nil {
		return nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	s := &seeder{a: a, sys: audit.WithVia(auth.WithPrincipal(ctx, auth.System), "cli"), ids: map[string]string{}}
	if err := s.users(ctx, username); err != nil {
		return err
	}
	now := a.Clock.Now()
	s.now = now
	loc := a.Svc.Loc
	if loc == nil {
		loc = time.UTC
	}
	t := now.In(loc)
	s.day = func(d, h, m int) *time.Time {
		v := time.Date(t.Year(), t.Month(), t.Day()+d, h, m, 0, 0, loc)
		return &v
	}
	for _, step := range []func() error{s.labelKeys, s.persona, s.rules, s.items, s.media, s.views, s.deliveries, s.pulseLog} {
		if err := step(); err != nil {
			return err
		}
	}
	_, err = a.DB.W.ExecContext(ctx, `INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING`,
		demoSeedKey, now.UTC().Format(time.RFC3339), domain.MS(now))
	return err
}

type seeder struct {
	a        *app.App
	sys      context.Context // system principal: sources, owners, idempotent creation
	user     context.Context // the demo user
	userID   string
	now      time.Time
	day      func(d, h, m int) *time.Time
	ids      map[string]string // demo key -> item id
	personID string
	ruleIDs  map[string]string
}

func (s *seeder) users(ctx context.Context, username string) error {
	list, err := s.a.Auth.ListUsers(s.sys)
	if err != nil {
		return err
	}
	var me *auth.User
	hasSam := false
	for i := range list {
		switch list[i].Username {
		case username:
			me = &list[i]
		case "sam":
			hasSam = true
		}
	}
	if me == nil {
		return fmt.Errorf("demo user %s not found", username)
	}
	if !hasSam {
		// A household member to mention and share with. The password is
		// random and never shown: sam is not meant to sign in.
		pw := make([]byte, 24)
		_, _ = rand.Read(pw)
		if _, err := s.a.Auth.CreateUser(s.sys, auth.CreateUserInput{Username: "sam", DisplayName: "Sam Rivera", Role: auth.RoleMember,
			Password: base64.RawURLEncoding.EncodeToString(pw)}); err != nil {
			return err
		}
	}
	perms := map[auth.Permission]bool{}
	for _, p := range auth.RolePermissions(me.Role) {
		perms[p] = true
	}
	s.userID = me.ID
	s.user = audit.WithVia(auth.WithPrincipal(ctx, &auth.Principal{Kind: auth.KindUser, UserID: me.ID, Username: me.Username, Role: me.Role,
		Perms: perms, AuthMethod: "system"}), "cli")
	return nil
}

func (s *seeder) labelKeys() error {
	v := func(value, name, color string) labels.LabelValue {
		return labels.LabelValue{Value: value, Name: name, Color: color}
	}
	keys := []labels.LabelKeyInput{
		{Key: "urgency", Name: "Urgency", Type: "enum", Icon: "flame", Values: []labels.LabelValue{
			v("high", "High", "urgent"), v("medium", "Medium", "time"), v("low", "Low", "neutral")}},
		{Key: "project", Name: "Project", Type: "enum", Icon: "folder", Values: []labels.LabelValue{
			v("home", "Home", "primary"), v("travel", "Travel", "location"), v("work", "Work", "mcp"), v("errands", "Errands", "time"),
			v("health", "Health", "urgent"), v("finance", "Finance", "neutral")}},
		{Key: "aisle", Name: "Aisle", Type: "enum", Icon: "shopping-cart", Values: []labels.LabelValue{
			v("produce", "Produce", "location"), v("bakery", "Bakery", "time"), v("dairy", "Dairy", "primary"), v("pantry", "Pantry", "neutral"),
			v("frozen", "Frozen", "primary"), v("household", "Household", "mcp")}},
		{Key: "effort", Name: "Effort", Type: "duration", Icon: "timer"},
		{Key: "qty", Name: "Quantity", Type: "text", Icon: "hash"},
		{Key: "trip", Name: "Trip", Type: "text", Icon: "plane"},
		{Key: "booking", Name: "Booking", Type: "enum", Icon: "ticket", Values: []labels.LabelValue{
			v("flight", "Flight", "primary"), v("stay", "Stay", "mcp"), v("activity", "Activity", "location"), v("food", "Food", "time"),
			v("transport", "Transport", "neutral")}},
		{Key: "collection", Name: "Collection", Type: "text", Icon: "palette"},
	}
	for _, k := range keys {
		if _, err := s.a.Svc.Labels.Get(s.user, k.Key); err == nil {
			continue
		}
		if _, err := s.a.Svc.Labels.Create(s.user, k); err != nil {
			return fmt.Errorf("label key %s: %w", k.Key, err)
		}
	}
	return nil
}

func (s *seeder) persona() error {
	if p, err := s.a.Svc.People.Get(s.user, "home-bot"); err == nil {
		s.personID = p.ID
		return nil
	}
	// Disabled, and on a .invalid host: the demo never sends a webhook.
	off := false
	p, err := s.a.Svc.People.Create(s.user, people.PersonInput{Handle: "home-bot", DisplayName: "Home bot", Color: "mcp", Icon: "bot",
		URL: "https://home-bot.invalid/api/webhook/orbit", Enabled: &off, When: `labels.project == "home"`})
	if err != nil {
		return fmt.Errorf("webhook persona: %w", err)
	}
	s.personID = p.ID
	return nil
}

// The two Pulse rules are the worked examples of docs/contracts/pulse.md,
// created disabled.
func (s *seeder) rules() error {
	s.ruleIDs = map[string]string{}
	list, err := s.a.Svc.Pulse.Rules.List(s.user)
	if err != nil {
		return err
	}
	for _, r := range list {
		s.ruleIDs[r.Name] = r.ID
	}
	off := false
	for _, in := range []rules.RuleInput{
		{Name: "Review requests", Description: "GitHub review requests for me become Inbox items due a day later.", Enabled: &off,
			Subject: "evt.github.pr.>", Action: "create_item",
			When: `type == "github.pr.review_requested.v1" && payload.requested_reviewer == "me"`,
			Fields: map[string]string{
				"title":  `"Review: " + payload.pull_request.title`,
				"body":   `payload.pull_request.html_url`,
				"labels": `{"source": "github", "repo": slug(payload.repository), "url": payload.pull_request.html_url}`,
				"tags":   `["review"]`,
				"due_at": `time + duration("24h")`,
			}},
		{Name: "Shipped", Description: "A shipped package becomes an item with its tracking number.", Enabled: &off,
			Subject: "evt.shop.package.shipped", Action: "create_item",
			Fields: map[string]string{"title": `"Package: " + payload.item`, "labels": `{"tracking": payload.tracking}`}},
	} {
		if _, ok := s.ruleIDs[in.Name]; ok {
			continue
		}
		r, err := s.a.Svc.Pulse.Rules.Create(s.user, in)
		if err != nil {
			return fmt.Errorf("pulse rule %s: %w", in.Name, err)
		}
		s.ruleIDs[r.Name] = r.ID
	}
	return nil
}

// demoItem is one item of the demo set.
type demoItem struct {
	key      string
	in       items.CreateItemInput
	source   string // user (default), mcp, telegram, pulse
	inbox    bool   // left untriaged
	pictures []picture
}

type picture struct {
	name      string
	w, h, hue int
	shape     int
}

func lbl(kv ...string) map[string]string {
	m := map[string]string{}
	for i := 0; i+1 < len(kv); i += 2 {
		m[kv[i]] = kv[i+1]
	}
	return m
}

func at(lat, lng float64) (*float64, *float64) { return &lat, &lng }

func place(name, address string, lat, lng float64) *items.Place {
	la, ln := at(lat, lng)
	return &items.Place{Name: name, Address: address, Lat: la, Lng: ln}
}

func (s *seeder) list() []demoItem {
	d := s.day
	rem := func(offset string) []reminders.ReminderInput { return []reminders.ReminderInput{{Offset: offset}} }
	var out []demoItem
	add := func(key string, in items.CreateItemInput) { out = append(out, demoItem{key: key, in: in}) }
	inbox := func(key, source string, meta map[string]any, in items.CreateItemInput) {
		in.SourceMeta = meta
		out = append(out, demoItem{key: key, in: in, source: source, inbox: true})
	}

	// Inbox: captures from the assistant, Telegram and Pulse waiting to be triaged.
	claude := map[string]any{"agent": "Claude", "via": "mcp"}
	inbox("inbox-dentist", "mcp", claude, items.CreateItemInput{Title: "Book a dental cleaning",
		BodyMD: "You mentioned the last check-up was in spring. The clinic has slots on Tuesday and Thursday mornings.",
		Labels: lbl("project", "health", "urgency", "medium", "effort", "15m")})
	inbox("inbox-insurance", "mcp", claude, items.CreateItemInput{Title: "Compare home insurance renewal quotes",
		BodyMD: "Renewal letter says the premium goes up 18%. Two alternatives to compare:\n\n- current insurer, new terms\n- the two quotes from last year",
		Labels: lbl("project", "finance", "urgency", "high", "effort", "1h"), DueAt: d(4, 18, 0)})
	inbox("inbox-jrpass", "mcp", claude, items.CreateItemInput{Title: "Decide: JR Pass or IC card for Tokyo",
		BodyMD: "Mostly city travel plus one Hakone day trip; a rechargeable IC card is likely cheaper.",
		Labels: lbl("project", "travel", "trip", "tokyo"), Tags: []string{"research"}})
	inbox("inbox-gift", "mcp", claude, items.CreateItemInput{Title: "Gift idea for Sam: ceramic pour-over set",
		Tags: []string{"gift", "idea"}, Mentions: []string{"sam"}})
	inbox("inbox-telegram", "telegram", map[string]any{"via": "telegram"}, items.CreateItemInput{Title: "Pick up the dry cleaning",
		Labels: lbl("project", "errands", "effort", "15m"), DueAt: d(1, 18, 0)})
	inbox("inbox-pulse", "pulse", map[string]any{"rule": "Review requests", "subject": "evt.github.pr.review_requested"},
		items.CreateItemInput{Title: "Review: Fix login redirect loop", BodyMD: "https://github.com/owner/repo/pull/7",
			Labels: lbl("project", "work", "source", "github", "repo", "owner-repo"), Tags: []string{"review"}, DueAt: d(1, 9, 0)})

	inbox("pulse-package", "pulse", map[string]any{"rule": "Shipped", "subject": "evt.shop.package.shipped"},
		items.CreateItemInput{Title: "Package: Trail running shoes", Labels: lbl("tracking", "1Z999AA10123456784")})
	out[len(out)-1].inbox = false // triaged since

	// Today: due today or overdue.
	add("today-bill", items.CreateItemInput{Title: "Pay the electricity bill", Labels: lbl("project", "finance", "urgency", "high", "effort", "15m"),
		DueAt: d(0, 18, 0), Tags: []string{"bills"}})
	add("today-plumber", items.CreateItemInput{Title: "Call the plumber about the kitchen tap @sam",
		BodyMD: "Drips even when fully closed. Sam can be home between 2 and 4.", Labels: lbl("project", "home", "urgency", "high"),
		Mentions: []string{"sam"}, DueAt: d(0, 11, 0), Visibility: "household"})
	add("today-budget", items.CreateItemInput{Title: "Send the Q4 budget draft", Labels: lbl("project", "work", "urgency", "medium", "effort", "2h"),
		DueAt: d(0, 16, 0)})
	add("today-plants", items.CreateItemInput{Title: "Water the balcony plants", Labels: lbl("project", "home", "urgency", "low", "effort", "15m"),
		DueAt: d(0, 8, 30), Visibility: "household"})
	add("today-library", items.CreateItemInput{Title: "Return library books", Labels: lbl("project", "errands", "urgency", "medium"),
		DueAt: d(-1, 17, 0), Place: place("Central Library", "Main Street 12", 54.6872, 25.2797)})
	add("today-pharmacy", items.CreateItemInput{Title: "Pick up the prescription", Labels: lbl("project", "health", "urgency", "medium"),
		DueAt: d(0, 17, 30), Place: place("Corner pharmacy", "Station Road 4", 54.6812, 25.2861)})
	add("today-gym", items.CreateItemInput{Title: "Gym: leg day", Labels: lbl("project", "health", "effort", "1h"), StartAt: d(0, 19, 0),
		EndAt: d(0, 20, 0), Tags: []string{"routine"}})
	add("today-lights", items.CreateItemInput{Title: "Turn the hallway lights on at sunset @home-bot", Labels: lbl("project", "home"),
		Mentions: []string{"home-bot"}, DueAt: d(0, 16, 45), Visibility: "household"})

	// Upcoming: dated after today, a few with reminders.
	add("up-passport", items.CreateItemInput{Title: "Renew passport before the Tokyo trip",
		BodyMD: "Needs a new photo and the old passport. Processing takes up to two weeks.",
		Labels: lbl("project", "travel", "urgency", "high", "effort", "1h"), DueAt: d(6, 12, 0), Reminders: rem("-2d")})
	add("up-dentist", items.CreateItemInput{Title: "Dentist appointment", Labels: lbl("project", "health"), StartAt: d(3, 9, 30), EndAt: d(3, 10, 15),
		Place: place("Smile Dental", "Pine Avenue 8", 54.6890, 25.2700), Reminders: []reminders.ReminderInput{{Offset: "-1h", Anchor: "start_at"}}})
	add("up-car", items.CreateItemInput{Title: "Car service and winter tyres", Labels: lbl("project", "errands", "urgency", "medium", "effort", "2h"),
		DueAt: d(5, 9, 0), Place: place("Northside Garage", "Industrial Road 21", 54.7120, 25.2500), Reminders: rem("-1d")})
	add("up-birthday", items.CreateItemInput{Title: "Mum's birthday dinner", Labels: lbl("project", "home"), StartAt: d(9, 19, 0), EndAt: d(9, 22, 0),
		Tags: []string{"family"}, Mentions: []string{"sam"}, Visibility: "household"})
	add("up-expenses", items.CreateItemInput{Title: "Submit the expense report", Labels: lbl("project", "work", "urgency", "medium", "effort", "30m"),
		DueAt: d(2, 17, 0)})
	add("up-review", items.CreateItemInput{Title: "Prepare the quarterly review", Labels: lbl("project", "work", "urgency", "high", "effort", "4h"),
		DueAt: d(4, 10, 0), Status: "in_progress"})
	add("up-anniversary", items.CreateItemInput{Title: "Book a table for our anniversary", Labels: lbl("project", "home", "urgency", "medium"),
		DueAt: d(7, 12, 0), Tags: []string{"family"}})

	// The Tokyo trip, three weeks out: flights, a stay, places on a timeline.
	trip := func(key, title, booking string, start, end *time.Time, p *items.Place, body string) {
		add(key, items.CreateItemInput{Title: title, BodyMD: body, Labels: lbl("trip", "tokyo", "booking", booking, "project", "travel"),
			StartAt: start, EndAt: end, Place: p})
	}
	trip("tokyo-flight-out", "Flight to Tokyo (HND)", "flight", d(21, 10, 20), d(22, 7, 5), place("Haneda Airport", "Ota City, Tokyo", 35.5494, 139.7798),
		"Seat 32A. Check-in opens 24 h before.")
	trip("tokyo-hotel", "Hotel in Shinjuku", "stay", d(22, 15, 0), d(27, 11, 0), place("Shinjuku hotel", "Kabukicho 1-19-1, Shinjuku, Tokyo", 35.6948, 139.7020),
		"Six nights, breakfast included. Ask for a high floor.")
	trip("tokyo-tsukiji", "Breakfast at Tsukiji Outer Market", "food", d(23, 7, 30), d(23, 9, 30), place("Tsukiji Outer Market", "Tsukiji 4, Chuo City, Tokyo", 35.6655, 139.7707), "")
	trip("tokyo-teamlab", "teamLab Planets", "activity", d(23, 14, 0), d(23, 16, 0), place("teamLab Planets", "Toyosu 6-1-16, Koto City, Tokyo", 35.6491, 139.7897),
		"Timed tickets; wear shorts, some rooms have water.")
	trip("tokyo-meiji", "Meiji Jingu and Harajuku walk", "activity", d(24, 9, 0), d(24, 12, 0), place("Meiji Jingu", "Yoyogikamizonocho 1-1, Shibuya, Tokyo", 35.6764, 139.6993), "")
	trip("tokyo-shibuya", "Sunset at Shibuya Sky", "activity", d(24, 16, 30), d(24, 18, 0), place("Shibuya Sky", "Shibuya 2-24-12, Shibuya, Tokyo", 35.6585, 139.7022),
		"Book the sunset slot a month ahead.")
	trip("tokyo-hakone", "Day trip to Hakone", "transport", d(25, 8, 0), d(25, 19, 0), place("Hakone-Yumoto", "Hakone, Kanagawa", 35.2324, 139.1069),
		"Romancecar from Shinjuku. Onsen in the afternoon.")
	trip("tokyo-ramen", "Ramen dinner in Ebisu", "food", d(26, 19, 0), nil, place("Ebisu", "Ebisu, Shibuya, Tokyo", 35.6467, 139.7101), "")
	trip("tokyo-flight-back", "Flight home", "flight", d(27, 12, 5), d(27, 18, 40), place("Haneda Airport", "Ota City, Tokyo", 35.5494, 139.7798), "")
	add("tokyo-phrases", items.CreateItemInput{Title: "Learn twenty basic Japanese phrases", Labels: lbl("trip", "tokyo", "project", "travel", "effort", "2h")})

	// Anytime: triaged, no date.
	for _, it := range []struct {
		key, title, body string
		labels           map[string]string
		tags             []string
	}{
		{"any-door", "Fix the squeaky bedroom door", "WD-40 first; if that fails, the hinge pin.", lbl("project", "home", "urgency", "low", "effort", "15m"), nil},
		{"any-grout", "Regrout the bathroom tiles", "", lbl("project", "home", "urgency", "medium", "effort", "4h"), []string{"diy"}},
		{"any-photos", "Back up the family photos", "Phone, laptop and the old SD cards, to the NAS and one offline drive.",
			lbl("project", "home", "urgency", "high", "effort", "2h"), nil},
		{"any-desk", "Research standing desks", "Want: electric, 140 × 70, memory presets. https://example.com/desks",
			lbl("project", "work", "urgency", "low", "effort", "1h"), []string{"research"}},
		{"any-coats", "Donate the old winter coats", "", lbl("project", "errands", "urgency", "low"), nil},
		{"any-herbs", "Plan a herb garden for the balcony", "Basil, mint, thyme, chives. Check how much sun the corner gets.",
			lbl("project", "home"), []string{"idea"}},
		{"any-book", "Read “The Overstory”", "", nil, []string{"reading"}},
		{"any-mealprep", "Idea: Sunday meal prep for the week", "Three bases (rice, roast vegetables, beans) and two sauces.", lbl("project", "home"),
			[]string{"idea", "cooking"}},
		{"any-taxes", "Collect documents for the tax return", "", lbl("project", "finance", "urgency", "medium", "effort", "1h"), nil},
		{"any-vacuum", "Run the robot vacuum when we leave @home-bot", "", lbl("project", "home"), nil},
	} {
		in := items.CreateItemInput{Title: it.title, BodyMD: it.body, Labels: it.labels, Tags: it.tags}
		if it.key == "any-vacuum" {
			in.Mentions, in.Visibility = []string{"home-bot"}, "household"
		}
		if it.key == "any-taxes" {
			in.Status = "in_progress"
		}
		add(it.key, in)
	}
	add("any-chair", items.CreateItemInput{Title: "Order a new desk chair", Labels: lbl("project", "work", "urgency", "medium"), Status: "done"})

	// Groceries, shared with the household, two already in the basket.
	for _, g := range []struct{ key, title, aisle, qty, status string }{
		{"g-bananas", "Bananas", "produce", "6", ""},
		{"g-avocados", "Avocados", "produce", "2", "done"},
		{"g-tomatoes", "Cherry tomatoes", "produce", "250 g", ""},
		{"g-spinach", "Baby spinach", "produce", "1 bag", ""},
		{"g-sourdough", "Sourdough loaf", "bakery", "1", ""},
		{"g-croissants", "Croissants", "bakery", "4", "done"},
		{"g-oatmilk", "Oat milk", "dairy", "2 l", ""},
		{"g-yogurt", "Greek yogurt", "dairy", "500 g", ""},
		{"g-rice", "Basmati rice", "pantry", "1 kg", ""},
		{"g-chickpeas", "Chickpeas", "pantry", "2 cans", ""},
		{"g-peas", "Frozen peas", "frozen", "", ""},
		{"g-soap", "Dish soap", "household", "1", ""},
	} {
		l := lbl("aisle", g.aisle, "project", "errands")
		if g.qty != "" {
			l["qty"] = g.qty
		}
		add(g.key, items.CreateItemInput{Title: g.title, Labels: l, Tags: []string{"groceries"}, Visibility: "household", Status: g.status})
	}

	// Moodboard: generated pictures at varied aspect ratios.
	for i, m := range []struct {
		key, title, collection string
		w, h, hue              int
	}{
		{"mood-stairs", "Terracotta stairwell", "Living room", 360, 540, 12},
		{"mood-river", "Morning over the river", "Living room", 640, 360, 205},
		{"mood-tiles", "Glazed kitchen tiles", "Kitchen", 480, 480, 170},
		{"mood-cypress", "Cypress row", "Garden", 300, 620, 110},
		{"mood-wall", "Gallery wall idea", "Living room", 720, 300, 280},
		{"mood-linen", "Linen and oak samples", "Bedroom", 520, 400, 35},
		{"mood-lamp", "Paper lamp shapes", "Living room", 400, 600, 48},
		{"mood-shelf", "Floating walnut shelf", "Kitchen", 600, 450, 25},
		{"mood-bath", "Green bathroom inspiration", "Bathroom", 450, 700, 150},
		{"mood-dusk", "Dusk colours for the bedroom", "Bedroom", 800, 450, 300},
		{"mood-rug", "Wool rug pattern", "Living room", 500, 500, 340},
	} {
		out = append(out, demoItem{key: m.key, in: items.CreateItemInput{Title: m.title, Labels: lbl("collection", m.collection, "project", "home"),
			Tags: []string{"moodboard"}}, pictures: []picture{{name: m.key[5:] + ".jpg", w: m.w, h: m.h, hue: m.hue, shape: i}}})
	}
	add("mood-voice", items.CreateItemInput{Title: "Voice note: lamp ideas from the flea market", BodyMD: "Recorded at the Sunday market.",
		Labels: lbl("collection", "Living room", "project", "home"), Tags: []string{"moodboard"}})
	return out
}

func (s *seeder) items() error {
	for _, it := range s.list() {
		o := items.CreateOptions{Source: "user", SourceEventID: "demo:" + it.key, OwnerID: s.userID, Triaged: !it.inbox}
		if it.source != "" {
			o.Source = it.source
		}
		created, err := s.a.Svc.Items.Create(s.sys, it.in, o)
		if err != nil {
			return fmt.Errorf("item %s: %w", it.key, err)
		}
		s.ids[it.key] = created.ID
	}
	return nil
}

// media uploads the moodboard pictures and the voice note (items that have
// no attachment yet).
func (s *seeder) media() error {
	for _, it := range s.list() {
		if len(it.pictures) == 0 && it.key != "mood-voice" {
			continue
		}
		id := s.ids[it.key]
		have, err := s.a.Svc.Attachments.List(s.user, id)
		if err != nil {
			return err
		}
		if len(have) > 0 {
			continue
		}
		if it.key == "mood-voice" {
			at, err := s.a.Svc.Attachments.Upload(s.user, attachments.UploadInput{ItemID: id, Filename: "lamp-ideas.wav", Declared: "audio/wav",
				Body: bytes.NewReader(demoVoice(6))})
			if err != nil {
				return fmt.Errorf("voice note: %w", err)
			}
			if _, err := s.a.Svc.Attachments.UpdateMeta(s.user, at.ID, at.Revision, map[string]any{"duration_sec": float64(6), "waveform": demoWaveform()}); err != nil {
				return fmt.Errorf("voice note meta: %w", err)
			}
			continue
		}
		for _, p := range it.pictures {
			if _, err := s.a.Svc.Attachments.Upload(s.user, attachments.UploadInput{ItemID: id, Filename: p.name, Declared: "image/jpeg",
				Body: bytes.NewReader(demoPicture(p.w, p.h, float64(p.hue), p.shape))}); err != nil {
				return fmt.Errorf("picture %s: %w", p.name, err)
			}
		}
	}
	return nil
}

func (s *seeder) views() error {
	list := []views.ViewInput{
		{Name: "Groceries", Slug: "groceries", Icon: "shopping-basket", Description: "Everything tagged #groceries, by aisle.",
			Filter: `"groceries" in tags && status != "archived"`, Layout: "aisle", GroupBy: "labels.aisle", Sort: "created_at:asc",
			VisibleFields: []string{"labels.qty"}, Options: map[string]any{"aisle": map[string]any{"group_key": "aisle", "qty_key": "qty"}}},
		{Name: "Tokyo trip", Slug: "tokyo-trip", Icon: "plane", Description: "Flights, stays and plans, day by day.",
			Filter: `labels.trip == "tokyo" && status != "archived"`, Layout: "timeline", Sort: "start_at:asc",
			VisibleFields: []string{"labels.booking", "place"},
			Options:       map[string]any{"timeline": map[string]any{"date_field": "auto", "color_by": "labels.booking"}}},
		{Name: "Moodboard", Slug: "moodboard", Icon: "images", Description: "Photos and voice notes for the flat.",
			Filter: `"moodboard" in tags && status != "archived"`, Layout: "gallery", Sort: "created_at:desc",
			VisibleFields: []string{"labels.collection", "tags"}, Options: map[string]any{"gallery": map[string]any{"size": "md"}}},
		{Name: "Priorities", Slug: "priorities", Icon: "kanban", Description: "Open work by urgency.",
			Filter: `labels.urgency != nil && status != "done" && status != "archived"`, Layout: "board", GroupBy: "labels.urgency",
			Sort: "due_at:asc", VisibleFields: []string{"labels.project", "labels.effort", "due_at"},
			Options: map[string]any{"board": map[string]any{"source": "group", "hide_empty": false}}},
		{Name: "Everything", Slug: "everything", Icon: "table", Description: "All items that are not archived.",
			Filter: `status != "archived"`, Layout: "table", Sort: "updated_at:desc",
			VisibleFields: []string{"status", "labels", "tags", "due_at", "place", "source", "created_at"},
			Options:       map[string]any{"table": map[string]any{"density": "comfortable"}}},
	}
	for _, v := range list {
		if _, err := s.a.Svc.Views.Get(s.user, v.Slug); err == nil {
			continue
		}
		if _, err := s.a.Svc.Views.Create(s.user, v); err != nil {
			return fmt.Errorf("view %s: %w", v.Slug, err)
		}
	}
	return nil
}

// deliveries records the bot's past webhook deliveries: one delivered, one
// that gave up. They are history only (the bot is disabled); nothing is
// queued.
func (s *seeder) deliveries() error {
	var n int
	if err := s.a.DB.R.QueryRow(`SELECT count(*) FROM webhook_deliveries WHERE person_id = ?`, s.personID).Scan(&n); err != nil || n > 0 {
		return err
	}
	bot, err := s.a.Svc.People.Get(s.user, s.personID)
	if err != nil {
		return err
	}
	for _, d := range []struct {
		key      string
		ago      time.Duration
		ok       bool
		attempts int
	}{
		{"any-vacuum", 26 * time.Hour, true, 1},
		{"today-lights", 3 * time.Hour, false, 3},
	} {
		it, err := s.a.Svc.Items.Get(s.user, s.ids[d.key])
		if err != nil {
			return err
		}
		when := s.now.Add(-d.ago)
		env := webhooks.Envelope{ID: ids.NewAt(ids.Event, when), Type: webhooks.EventType, Time: when.UTC(),
			Person: webhooks.EnvPerson{ID: bot.ID, Handle: bot.Handle, DisplayName: bot.DisplayName},
			Actor:  webhooks.Actor{Kind: string(auth.KindUser), UserID: s.userID, Via: "http"}, Item: it}
		body, _ := json.Marshal(env)
		status, respStatus, respBody, errText := "delivered", any(200), `{"ok":true}`, ""
		delivered := any(domain.MS(when.Add(400 * time.Millisecond)))
		log := []map[string]any{{"at": when.Add(400 * time.Millisecond), "status": 200, "latency_ms": 142}}
		if !d.ok {
			status, respStatus, respBody, errText, delivered = "dead", nil, "", "connection timed out", nil
			log = []map[string]any{
				{"at": when, "latency_ms": 10000, "error": "connection timed out"},
				{"at": when.Add(time.Minute), "latency_ms": 10000, "error": "connection timed out"},
				{"at": when.Add(6 * time.Minute), "latency_ms": 10000, "error": "connection timed out"},
			}
		}
		last := log[len(log)-1]["at"].(time.Time)
		logJSON, _ := json.Marshal(log)
		if _, err := s.a.DB.W.Exec(`INSERT INTO webhook_deliveries(id, person_id, item_id, event_id, event_type, body, status, attempts, max_attempts,
			next_attempt_at, last_attempt_at, delivered_at, response_status, response_body, latency_ms, error, attempt_log, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			ids.NewAt(ids.Delivery, when), bot.ID, it.ID, env.ID, webhooks.EventType, string(body), status, d.attempts, 3,
			domain.MS(when), domain.MS(last), delivered, respStatus, respBody, log[len(log)-1]["latency_ms"], errText, string(logJSON),
			domain.MS(when), domain.MS(last)); err != nil {
			return fmt.Errorf("webhook delivery: %w", err)
		}
	}
	return nil
}

// pulseLog records what the rules did before they were disabled: the review
// request that became the Inbox item, its redelivery, an event the condition
// skipped and a shipped package.
func (s *seeder) pulseLog() error {
	var n int
	if err := s.a.DB.R.QueryRow(`SELECT count(*) FROM pulse_event_log WHERE owner_id = ?`, s.userID).Scan(&n); err != nil || n > 0 {
		return err
	}
	review, shipped := s.ruleIDs["Review requests"], s.ruleIDs["Shipped"]
	pr := `{"requested_reviewer":"me","repository":"Owner/Repo","pull_request":{"title":"Fix login redirect loop","html_url":"https://github.com/owner/repo/pull/7"}}`
	for i, r := range []struct {
		rule, subject, typ, outcome, action, item, errText, payload string
		ago                                                         time.Duration
		sameEvent                                                   bool
	}{
		{shipped, "evt.shop.package.shipped", "shop.package.shipped.v1", "matched", "created", s.ids["pulse-package"], "",
			`{"tracking":"1Z999AA10123456784","item":"Trail running shoes"}`, 50 * time.Hour, false},
		{review, "evt.github.pr.review_requested", "github.pr.review_requested.v1", "skipped", "", "", "condition is false",
			`{"requested_reviewer":"someone-else","repository":"Owner/Repo","pull_request":{"title":"Bump dependencies"}}`, 30 * time.Hour, false},
		{review, "evt.github.pr.review_requested", "github.pr.review_requested.v1", "matched", "created", s.ids["inbox-pulse"], "", pr, 5 * time.Hour, false},
		{review, "evt.github.pr.review_requested", "github.pr.review_requested.v1", "duplicate", "", s.ids["inbox-pulse"], "", pr, 5*time.Hour - time.Minute, true},
	} {
		when := s.now.Add(-r.ago)
		eventID := fmt.Sprintf("demo-%d", i)
		if r.sameEvent {
			eventID = fmt.Sprintf("demo-%d", i-1)
		}
		source := "github-bridge"
		if r.rule == shipped {
			source = "shop-bridge"
		}
		if _, err := s.a.DB.W.Exec(`INSERT INTO pulse_event_log(id, rule_id, owner_id, event_id, subject, type, source, event_time, outcome,
			action, item_id, error, payload, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			ids.NewAt(ids.PulseEvent, when), r.rule, s.userID, eventID, r.subject, r.typ, source, domain.MS(when.Add(-2*time.Second)), r.outcome,
			r.action, r.item, r.errText, r.payload, domain.MS(when)); err != nil {
			return fmt.Errorf("pulse event log: %w", err)
		}
	}
	return nil
}
