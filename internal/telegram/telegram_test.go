package telegram

import (
	"strings"
	"testing"

	"github.com/aurimasniekis/go-orbit/internal/domain"
	"github.com/aurimasniekis/go-orbit/internal/notify"
	"github.com/aurimasniekis/go-orbit/internal/platform/ids"
)

func TestCallbackDataRoundTrip(t *testing.T) {
	nid := ids.New(ids.Notification)
	for _, a := range []string{domain.ActionDone, domain.ActionSnooze1h, domain.ActionTomorrow} {
		data := callbackData(a, nid)
		if len(data) > 64 {
			t.Fatalf("%s: callback data is %d bytes; Telegram allows 64", a, len(data))
		}
		got, id, ok := parseCallback(data)
		if !ok || got != a || id != nid {
			t.Fatalf("parse(%q) = %q %q %v", data, got, id, ok)
		}
	}
	for _, bad := range []string{"", "a:d", "a:x:" + nid, "b:d:" + nid, "a:d:itm_01", "a:d:" + nid + ":x"} {
		if _, _, ok := parseCallback(bad); ok {
			t.Fatalf("parse(%q) accepted", bad)
		}
	}
}

func TestRenderEscapesAndAddsButtons(t *testing.T) {
	s := &Service{o: Options{PublicURL: "https://orbit.example"}}
	text, markup := s.Render(notify.Delivery{ID: "ntf_1", Title: "<b>Pay</b> & go", Body: "Due <soon>", ItemID: "itm_1",
		Actions: []string{domain.ActionTomorrow, domain.ActionDone}})
	if !strings.Contains(text, "&lt;b&gt;Pay&lt;/b&gt; &amp; go") || !strings.Contains(text, "Due &lt;soon&gt;") {
		t.Fatalf("not escaped: %s", text)
	}
	if !strings.Contains(text, `href="https://orbit.example/?item=itm_1"`) {
		t.Fatalf("no link: %s", text)
	}
	if markup == nil || len(markup.InlineKeyboard[0]) != 2 || markup.InlineKeyboard[0][0].Text != "Done" || markup.InlineKeyboard[0][1].Text != "Tomorrow 9:00" {
		t.Fatalf("buttons: %+v", markup)
	}
	s.o.PublicURL = "http://127.0.0.1:8080"
	if text, markup := s.Render(notify.Delivery{ID: "ntf_1", Title: "x"}); strings.Contains(text, "href") || markup != nil {
		t.Fatalf("plain-http link or buttons without actions: %s %+v", text, markup)
	}
}

func TestCodeHashIsCaseInsensitive(t *testing.T) {
	c := newCode()
	if len(c) != codeLength || strings.Trim(c, codeAlphabet) != "" {
		t.Fatalf("code %q", c)
	}
	if codeHash(c) != codeHash(" "+strings.ToLower(c)+" ") {
		t.Fatal("code hash depends on case or spaces")
	}
}
