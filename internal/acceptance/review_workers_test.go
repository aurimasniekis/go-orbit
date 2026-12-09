package acceptance_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"
)

// TestTelegramUpdateInterruptedByCrashIsRecovered (QRY-10): an update
// recorded but never finished (the process died mid-way) is processed by
// telegram.recover once it is stale, exactly once.
func TestTelegramUpdateInterruptedByCrashIsRecovered(t *testing.T) {
	f := newFakeTelegram(t)
	e := telegramEnv(t, f, "polling")
	var code struct {
		Code string `json:"code"`
	}
	e.Admin.MustDo(http.MethodPost, "/telegram/link-codes", nil, 201, &code)
	f.push(tgMessage(1, annChat, annUser, 1, map[string]any{"text": "/link " + code.Code}))
	runJob(t, e, "telegram.poll")
	onlyReply(t, f, annChat, "Linked to Orbit")
	if n := countRows(t, e, `SELECT count(*) FROM telegram_updates WHERE update_id = 1 AND done_at IS NOT NULL AND payload IS NULL`); n != 1 {
		t.Fatal("a handled update is not marked done")
	}

	// Simulate a crash: update 2 was recorded (so polling moved past it) but
	// its capture never ran.
	body, _ := json.Marshal(tgMessage(2, annChat, annUser, 2, map[string]any{"text": "Recovered note"}))
	if _, err := e.App.DB.W.Exec(`INSERT INTO telegram_updates(update_id, received_at, payload) VALUES (2, ?, ?)`,
		e.Clock.Now().UnixMilli(), string(body)); err != nil {
		t.Fatal(err)
	}
	runJob(t, e, "telegram.recover")
	if n := countRows(t, e, `SELECT count(*) FROM items WHERE title = 'Recovered note'`); n != 0 {
		t.Fatal("a fresh unfinished update was taken over")
	}
	e.Clock.Advance(6 * time.Minute)
	runJob(t, e, "telegram.recover")
	if n := countRows(t, e, `SELECT count(*) FROM items WHERE title = 'Recovered note'`); n != 1 {
		t.Fatalf("%d recovered items", n)
	}
	onlyReply(t, f, annChat, "Saved to your Inbox: Recovered note")
	if n := countRows(t, e, `SELECT count(*) FROM telegram_updates WHERE update_id = 2 AND done_at IS NOT NULL AND payload IS NULL`); n != 1 {
		t.Fatal("the recovered update is not marked done")
	}
	e.Clock.Advance(6 * time.Minute)
	runJob(t, e, "telegram.recover")
	if n := countRows(t, e, `SELECT count(*) FROM items WHERE title = 'Recovered note'`); n != 1 {
		t.Fatalf("recovered twice: %d", n)
	}
}
