package acceptance_test

import (
	"bytes"
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/aurimasniekis/go-orbit/internal/apptest"
)

type tgSent struct {
	Chat    int64
	Text    string
	Buttons map[string]string // button text -> callback data
}

// sent returns and forgets the sendMessage calls.
func (f *fakeTelegram) sent() []tgSent {
	var out []tgSent
	for _, c := range f.take("sendMessage") {
		s := tgSent{Buttons: map[string]string{}}
		chat, _ := c.Params["chat_id"].(float64)
		s.Chat = int64(chat)
		s.Text, _ = c.Params["text"].(string)
		if m, ok := c.Params["reply_markup"].(map[string]any); ok {
			rows, _ := m["inline_keyboard"].([]any)
			for _, r := range rows {
				for _, b := range r.([]any) {
					bm := b.(map[string]any)
					s.Buttons[bm["text"].(string)], _ = bm["callback_data"].(string)
				}
			}
		}
		out = append(out, s)
	}
	return out
}

// answers returns and forgets the answerCallbackQuery texts.
func (f *fakeTelegram) answers() []string {
	var out []string
	for _, c := range f.take("answerCallbackQuery") {
		s, _ := c.Params["text"].(string)
		out = append(out, s)
	}
	return out
}

func onlyReply(t *testing.T, f *fakeTelegram, chat int64, want string) {
	t.Helper()
	got := f.sent()
	if len(got) != 1 || got[0].Chat != chat || !strings.Contains(got[0].Text, want) {
		t.Fatalf("want one reply to %d containing %q, got %+v", chat, want, got)
	}
}

func telegramItemID(t *testing.T, e *apptest.Env, title string) string {
	t.Helper()
	var id string
	if err := e.App.DB.R.QueryRow(`SELECT id FROM items WHERE source = 'telegram' AND title = ?`, title).Scan(&id); err != nil {
		t.Fatalf("telegram item %q: %v", title, err)
	}
	return id
}

const (
	annChat, annUser = int64(5001), int64(4201)
	bobChat, bobUser = int64(6001), int64(4202)
	strangerChat     = int64(7001)
)

func TestTelegramLinkCaptureAndButtons(t *testing.T) {
	f := newFakeTelegram(t)
	e := telegramEnv(t, f, "polling")
	c := e.Admin
	poll := func(updates ...map[string]any) {
		t.Helper()
		f.push(updates...)
		runJob(t, e, "telegram.poll")
	}

	var st struct {
		Configured  bool   `json:"configured"`
		Mode        string `json:"mode"`
		BotUsername string `json:"bot_username"`
		Linked      bool   `json:"linked"`
		Links       int    `json:"links"`
	}
	c.MustDo(http.MethodGet, "/telegram/status", nil, 200, &st)
	if !st.Configured || st.Mode != "polling" || st.Linked {
		t.Fatalf("status before linking %+v", st)
	}

	// Link: a one-time code redeemed from a private chat.
	var code struct {
		Code     string `json:"code"`
		Command  string `json:"command"`
		DeepLink string `json:"deep_link"`
	}
	c.MustDo(http.MethodPost, "/telegram/link-codes", nil, 201, &code)
	if len(code.Code) != 10 || code.Command != "/link "+code.Code {
		t.Fatalf("link code %+v", code)
	}
	poll(tgMessage(1, annChat, annUser, 1, map[string]any{"text": "/start " + code.Code}))
	if calls := f.take("deleteWebhook", "getMe"); len(calls) != 2 {
		t.Fatalf("polling did not clear the webhook and identify the bot: %+v", calls)
	}
	onlyReply(t, f, annChat, "Linked to Orbit as admin.")
	poll(tgMessage(2, strangerChat, 9, 1, map[string]any{"text": "/link " + code.Code}))
	onlyReply(t, f, strangerChat, "not valid or has expired")

	var links struct {
		Items []struct {
			ID       string `json:"id"`
			ChatID   int64  `json:"chat_id"`
			Username string `json:"username"`
		}
	}
	c.MustDo(http.MethodGet, "/telegram/links", nil, 200, &links)
	if len(links.Items) != 1 || links.Items[0].ChatID != annChat || links.Items[0].Username != "ann" {
		t.Fatalf("links %+v", links.Items)
	}
	c.MustDo(http.MethodGet, "/telegram/status", nil, 200, &st)
	if !st.Linked || st.Links != 1 || st.BotUsername != "orbit_test_bot" {
		t.Fatalf("status after linking %+v", st)
	}
	if !slices.Contains(e.AuditActions(), "telegram.link:success") {
		t.Fatal("link not audited")
	}

	// Unlinked chats get help and create nothing.
	poll(tgMessage(3, strangerChat, 9, 2, map[string]any{"text": "Steal this"}))
	onlyReply(t, f, strangerChat, "This chat is not linked to Orbit.")
	if n := countRows(t, e, `SELECT count(*) FROM items`); n != 0 {
		t.Fatalf("%d items from an unlinked chat", n)
	}

	// Text capture: Inbox item owned by the linked user, tokens parsed.
	poll(tgMessage(10, annChat, annUser, 2, map[string]any{"text": "Buy milk #groceries"}))
	onlyReply(t, f, annChat, "Saved to your Inbox: Buy milk")
	milk := getRemItem(t, c, telegramItemID(t, e, "Buy milk"))
	if milk.Source != "telegram" || milk.TriagedAt != nil || !slices.Equal(milk.Tags, []string{"groceries"}) || milk.Status != "open" {
		t.Fatalf("captured item %+v", milk.item)
	}

	// The same update again, and the same message under a new update id: once.
	poll(tgMessage(10, annChat, annUser, 99, map[string]any{"text": "Duplicate update"}),
		tgMessage(11, annChat, annUser, 2, map[string]any{"text": "Buy milk #groceries"}))
	if got := f.sent(); len(got) != 0 {
		t.Fatalf("replies to redelivered updates: %+v", got)
	}
	if n := countRows(t, e, `SELECT count(*) FROM items`); n != 1 {
		t.Fatalf("%d items after redelivery", n)
	}

	// A photo with a caption is attached (largest size); oversized files are refused.
	png := testPNG(t, 8, 8)
	f.addFile("photo-big", png)
	poll(tgMessage(12, annChat, annUser, 3, map[string]any{"caption": "Receipt", "photo": []map[string]any{
		{"file_id": "photo-small", "width": 2, "height": 2, "file_size": 10},
		{"file_id": "photo-big", "width": 8, "height": 8, "file_size": len(png)}}}))
	onlyReply(t, f, annChat, "Saved to your Inbox: Receipt")
	receipt := getRemItem(t, c, telegramItemID(t, e, "Receipt"))
	if len(receipt.Attachments) != 1 {
		t.Fatalf("photo not attached: %+v", receipt.Attachments)
	}
	f.addFile("huge", bytes.Repeat([]byte("x"), 70<<10))
	poll(tgMessage(13, annChat, annUser, 4, map[string]any{"document": map[string]any{"file_id": "huge", "file_name": "dump.bin"}}))
	onlyReply(t, f, annChat, "Not attached: file: too large")
	if dump := getRemItem(t, c, telegramItemID(t, e, "dump.bin")); len(dump.Attachments) != 0 {
		t.Fatalf("oversized file attached: %+v", dump.Attachments)
	}

	// A reminder reaches the chat with three buttons.
	now := e.Clock.Now()
	rent := createItem(t, c, map[string]any{"title": "Pay rent", "due_at": now.Add(time.Hour),
		"reminders": []map[string]any{{"offset": "-58m", "anchor": "due_at"}}})
	e.Clock.Advance(3 * time.Minute)
	runJob(t, e, "reminders.fire")
	msgs := f.sent()
	if len(msgs) != 1 || msgs[0].Chat != annChat || !strings.HasPrefix(msgs[0].Text, "<b>Pay rent</b>\nDue ") || len(msgs[0].Buttons) != 3 {
		t.Fatalf("reminder message %+v", msgs)
	}
	done, snooze := msgs[0].Buttons["Done"], msgs[0].Buttons["Snooze 1h"]
	if done == "" || snooze == "" || msgs[0].Buttons["Tomorrow 9:00"] == "" {
		t.Fatalf("buttons %+v", msgs[0].Buttons)
	}
	if sent := listNotifications(t, c, "sent"); len(sent) != 1 || sent[0].Channel != "telegram" {
		t.Fatalf("notifications %+v", sent)
	}

	// A tap from a chat that is not linked only gets an answer.
	poll(tgCallback(20, strangerChat, 9, 101, done))
	if a := f.answers(); len(a) != 1 || a[0] != "This chat is not linked to Orbit." {
		t.Fatalf("unlinked answer %q", a)
	}
	if edits := f.take("editMessageText"); len(edits) != 0 {
		t.Fatalf("edited for an unlinked chat: %+v", edits)
	}
	if got := getRemItem(t, c, rent.ID); got.Status != "open" || got.Reminders[0].State != "fired" {
		t.Fatalf("unlinked tap changed the item: %s %+v", got.Status, got.Reminders)
	}

	// Another linked user cannot use someone else's button.
	bob := e.NewMember("bob")
	bob.MustDo(http.MethodPost, "/telegram/link-codes", nil, 201, &code)
	poll(tgMessage(21, bobChat, bobUser, 1, map[string]any{"text": "/link " + strings.ToLower(code.Code)}))
	onlyReply(t, f, bobChat, "Linked to Orbit as bob.")
	poll(tgCallback(22, bobChat, bobUser, 5, done), tgCallback(23, annChat, annUser, 101, "a:x:garbage"))
	if a := f.answers(); !slices.Equal(a, []string{"This button is no longer valid.", "This button is no longer valid."}) {
		t.Fatalf("foreign and malformed buttons %q", a)
	}

	// Snooze: answered, the message edited, the reminder re-armed.
	poll(tgCallback(24, annChat, annUser, 101, snooze))
	if a := f.answers(); len(a) != 1 || a[0] == "" {
		t.Fatalf("snooze answer %q", a)
	}
	edits := f.take("editMessageText")
	loc, err := time.LoadLocation(e.Cfg.Locale.Timezone)
	if err != nil {
		t.Fatal(err)
	}
	want := "Snoozed until " + e.Clock.Now().Add(time.Hour).In(loc).Format("Mon 2 Jan 15:04")
	if len(edits) != 1 || edits[0].Params["message_id"] != float64(101) || !strings.Contains(edits[0].Params["text"].(string), want) {
		t.Fatalf("edit %+v, want %q", edits, want)
	}
	if got := getRemItem(t, c, rent.ID); got.Reminders[0].State != "snoozed" || !sameTime(got.Reminders[0].NextFireAt, e.Clock.Now().Add(time.Hour)) {
		t.Fatalf("after snooze %+v", got.Reminders)
	}

	// Done completes the item; the same callback again is ignored.
	poll(tgCallback(25, annChat, annUser, 101, done))
	poll(tgCallback(25, annChat, annUser, 101, done))
	if a := f.answers(); len(a) != 1 {
		t.Fatalf("done answered %d times", len(a))
	}
	if edits := f.take("editMessageText"); len(edits) != 1 || !strings.Contains(edits[0].Params["text"].(string), "<i>") {
		t.Fatalf("done edit %+v", edits)
	}
	if got := getRemItem(t, c, rent.ID); got.Status != "done" || got.Reminders[0].State != "cancelled" {
		t.Fatalf("after done: %s %+v", got.Status, got.Reminders)
	}

	// Telegram 5xx: retried with backoff, then delivered.
	f.mu.Lock()
	f.failSend = []int{502}
	f.mu.Unlock()
	createItem(t, c, map[string]any{"title": "Call mum", "reminders": []map[string]any{{"at": e.Clock.Now().Add(time.Minute)}}})
	e.Clock.Advance(2 * time.Minute)
	runJob(t, e, "reminders.fire")
	pending := listNotifications(t, c, "pending")
	if len(pending) != 1 || pending[0].Attempts != 1 || pending[0].LastError != "Telegram answered 502" {
		t.Fatalf("after a 502 %+v", pending)
	}
	f.take("sendMessage")
	e.Clock.Advance(31 * time.Second)
	runJob(t, e, "notify.deliver")
	if got := f.sent(); len(got) != 1 || !strings.Contains(got[0].Text, "Call mum") {
		t.Fatalf("retry %+v", got)
	}

	// /unlink disconnects the chat; later messages get help.
	poll(tgMessage(30, annChat, annUser, 6, map[string]any{"text": "/unlink"}))
	onlyReply(t, f, annChat, "no longer linked")
	poll(tgMessage(31, annChat, annUser, 7, map[string]any{"text": "After unlink"}))
	onlyReply(t, f, annChat, "This chat is not linked to Orbit.")
	c.MustDo(http.MethodGet, "/telegram/links", nil, 200, &links)
	if len(links.Items) != 0 {
		t.Fatalf("links after /unlink %+v", links.Items)
	}

	// The bot token never reaches stored rows.
	secret := strings.SplitN(tgToken, ":", 2)[1]
	for _, q := range []string{
		`SELECT count(*) FROM notifications WHERE instr(coalesce(last_error, ''), ?) > 0`,
		`SELECT count(*) FROM audit_log WHERE instr(coalesce(details, ''), ?) > 0`,
	} {
		if n := countRows(t, e, q, secret); n != 0 {
			t.Fatalf("token stored: %s", q)
		}
	}
}

func TestTelegramWebhook(t *testing.T) {
	f := newFakeTelegram(t)
	e := telegramEnv(t, f, "webhook")
	post := func(secret string, body []byte) int {
		t.Helper()
		req, _ := http.NewRequest(http.MethodPost, e.Server.URL+"/api/v1/telegram/webhook", bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if secret != "" {
			req.Header.Set("X-Telegram-Bot-Api-Secret-Token", secret)
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp.StatusCode
	}
	update, _ := json.Marshal(tgMessage(41, strangerChat, 9, 1, map[string]any{"text": "hello"}))

	for name, tc := range map[string]struct {
		secret string
		body   []byte
		want   int
	}{
		"no secret":    {"", update, 401},
		"wrong secret": {"hook_secret-124", update, 401},
		"prefix":       {"hook_secret-12", update, 401},
		"bad body":     {"hook_secret-123", []byte("{"), 400},
	} {
		if got := post(tc.secret, tc.body); got != tc.want {
			t.Fatalf("%s: %d, want %d", name, got, tc.want)
		}
	}
	if got := f.sent(); len(got) != 0 {
		t.Fatalf("rejected updates were handled: %+v", got)
	}
	if code := post("hook_secret-123", update); code != 200 {
		t.Fatalf("valid webhook: %d", code)
	}
	onlyReply(t, f, strangerChat, "This chat is not linked to Orbit.")
	if code := post("hook_secret-123", update); code != 200 {
		t.Fatalf("duplicate webhook: %d", code)
	}
	if got := f.sent(); len(got) != 0 {
		t.Fatalf("duplicate update handled again: %+v", got)
	}

	runJob(t, e, "telegram.webhook")
	hooks := f.take("setWebhook")
	if len(hooks) != 1 || hooks[0].Params["url"] != e.Cfg.HTTP.PublicURL+"/api/v1/telegram/webhook" || hooks[0].Params["secret_token"] != "hook_secret-123" {
		t.Fatalf("setWebhook %+v", hooks)
	}
	if err := e.App.RunJob(sysCtx(t), "telegram.poll"); err == nil {
		t.Fatal("polling job registered in webhook mode")
	}
}

func TestTelegramNotConfigured(t *testing.T) {
	e := apptest.Start(t)
	c := e.Admin
	var st struct {
		Telegram struct {
			Configured bool `json:"configured"`
			Linked     bool `json:"linked"`
		} `json:"telegram"`
		WebPush struct {
			Configured    bool `json:"configured"`
			Subscriptions int  `json:"subscriptions"`
		} `json:"web_push"`
		Pulse struct {
			Enabled   bool `json:"enabled"`
			Connected bool `json:"connected"`
		} `json:"pulse"`
	}
	r := c.MustDo(http.MethodGet, "/integrations/status", nil, 200, &st)
	if st.Telegram.Configured || st.Telegram.Linked || !st.WebPush.Configured || st.WebPush.Subscriptions != 0 || st.Pulse.Enabled || st.Pulse.Connected {
		t.Fatalf("integrations %s", r.Body)
	}
	c.MustDo(http.MethodGet, "/telegram/status", nil, 200, &st.Telegram)
	if st.Telegram.Configured {
		t.Fatal("telegram reported configured")
	}
	if r := c.Do(http.MethodPost, "/telegram/link-codes", nil); r.Status != 409 {
		t.Fatalf("link code without telegram: %d", r.Status)
	}
	var links struct{ Items []any }
	c.MustDo(http.MethodGet, "/telegram/links", nil, 200, &links)
	if links.Items == nil || len(links.Items) != 0 {
		t.Fatalf("links %+v", links)
	}
	req, _ := http.NewRequest(http.MethodPost, e.Server.URL+"/api/v1/telegram/webhook", strings.NewReader(`{"update_id":1}`))
	req.Header.Set("X-Telegram-Bot-Api-Secret-Token", "anything")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 404 {
		t.Fatalf("webhook without telegram: %d", resp.StatusCode)
	}

	// Reminders still fire (no channel to deliver to) and the item API works.
	it := createItem(t, c, map[string]any{"title": "Quiet", "reminders": []map[string]any{{"at": e.Clock.Now().Add(time.Minute)}}})
	e.Clock.Advance(2 * time.Minute)
	runJob(t, e, "reminders.fire")
	if got := getRemItem(t, c, it.ID); got.Reminders[0].State != "fired" {
		t.Fatalf("reminder %+v", got.Reminders)
	}
	if n := countRows(t, e, `SELECT count(*) FROM notifications`); n != 0 {
		t.Fatalf("%d notifications without channels", n)
	}
}
