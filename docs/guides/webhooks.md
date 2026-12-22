# Webhook personas

A webhook persona is a non-human person, such as `@home-bot`. When an item mentions it, Orbit POSTs the whole
item as signed JSON to the persona's URL. Use one to hand items to a home automation server, a script or another
assistant.

## Set one up

Create the persona under **People & bots** in the web UI, through `create-person` (`POST /api/v1/people`), with
Terraform (`orbit_person`, [terraform.md](terraform.md)) or with the `create_person` MCP tool. This needs the
`automations.manage` permission.

![The People and bots screen: two humans with their handles and mention counts, and a disabled bot named Home bot with its host](../../site/public/screenshots/people.png "People & bots: everyone and everything you can mention")

```json
{ "handle": "home-bot", "display_name": "Home bot", "url": "https://hooks.example.com/orbit",
  "when": "labels.room != nil", "headers": { "X-Api-Key": "…" } }
```

The response includes `secret` (`whsec_…`). It is shown once only, so store it in the receiver straight away. If you
lose it, call `rotate-person-secret` (`POST /api/v1/people/{id}/rotate-secret`) or use **Rotate** in the web UI. The
values of `headers` are secret too: Orbit encrypts them at rest and never returns them.

Over MCP the secret is withheld: `create_person` returns the persona with an empty `secret` and a `secret_notice`,
and rotating is not an MCP tool. A signing secret must not enter an assistant's context. Read it in the web UI or
through the REST API.

Orbit sends a delivery when an item is saved and all of these are true:

- the item newly mentions the persona, either as an `@home-bot` token in the title or notes or in the `mentions`
  field;
- the persona is enabled;
- the item matches the persona's `when` filter, if it has one. The filter uses the same language as `find_items`.

Each persona fires once per mention. Later edits to the item do not send it again. If you remove the mention and
add it back, that counts as a new mention. If an item mentions the persona but does not match `when`, the persona
fires on the first later save where the item does match.

Only public `http` and `https` destinations are allowed. Orbit refuses private, loopback, link-local and cloud
metadata addresses when you save the URL. It checks again every time it connects, which also covers DNS changes.
Orbit never follows redirects.

To reach a bot on your own network, list its range in `webhooks.allowed_cidrs` (for example
`["192.168.1.0/24"]`, or `ORBIT_WEBHOOKS_ALLOWED_CIDRS=192.168.1.0/24`). Listed private and loopback ranges are
allowed. Link-local and cloud metadata addresses (`169.254.0.0/16`, `fe80::/10` and the like) stay blocked even
when you list them.

## What is sent

```http
POST /orbit HTTP/1.1
Content-Type: application/json
User-Agent: orbit/<version>
Orbit-Event: orbit.item.mentioned.v1
Orbit-Delivery: dlv_01…
Orbit-Signature: t=1765200000,v1=5f2c…
X-Api-Key: …

{ "id": "evt_01…", "type": "orbit.item.mentioned.v1", "time": "2026-12-08T13:20:00Z",
  "person": { "id": "per_01…", "handle": "home-bot", "display_name": "Home bot" },
  "actor": { "kind": "user", "user_id": "usr_01…", "handle": "aurimas", "display_name": "Aurimas", "via": "http" },
  "item": { …the item exactly as GET /api/v1/items/{id} returns it; attachment url and thumb_url are absolute… } }
```

- `id` stays the same on every retry and redelivery, so use it to drop duplicates. `Orbit-Delivery` changes when
  you redeliver.
- `actor.kind` is `user` (browser), `token` (API or MCP, with `via: "mcp"` for MCP) or `system` (Pulse,
  Telegram or the CLI).
- Attachment URLs need an Orbit session or token to download.
- A `test-person` send has `"test": true` and a sample item. It is never stored or retried.

## Responses, retries and dead letters

| Receiver answers | Orbit does |
|---|---|
| any 2xx within 10 s | marks the delivery `delivered` |
| `410 Gone` | marks it `dead` and **disables the persona**: no new deliveries until you enable it again |
| anything else, a timeout or a connection error | retries after 30 s, then 1, 2, 4 … minutes (±20 % jitter, at most 6 h; a longer `Retry-After` is honoured). After `webhooks.max_attempts` attempts (default 10) the delivery is `dead` |
| a 3xx | counts as a failure: redirects are not followed |

Orbit keeps the first 4 KiB of each response. The **Webhooks** screen, `list-webhook-deliveries` and
`get-webhook-delivery` show the status, every attempt, the last error and the exact request body.
`redeliver-webhook-delivery` queues the same body again. The list filters by `status`: `pending` (queued, never
attempted), `retrying` (failed at least once, will be tried again), `sending`, `delivered` and `dead`. Finished
deliveries are kept for `webhooks.retention` (default 30 days). Reading deliveries needs `automations.manage`,
because a delivery contains the whole item.

![The Webhooks screen: a table of deliveries to Home bot, one dead after three attempts and one delivered with response 200](../../site/public/screenshots/webhook-deliveries.png "The Webhooks screen: the delivery log")

A delivery about an item that is in the trash is never sent: it is marked `dead` with the error "the item is in
the trash", and restoring the item does not revive it (use `redeliver-webhook-delivery`). A delivery whose
attempt is already in flight when the item is trashed finishes that attempt; if the attempt would be retried, it is
marked `dead` instead. Both changes appear in the change feed like any other delivery update.

Delivery is at least once. A crash between sending and recording the result sends the same envelope again, with the
same `id`.

## Verify the signature

`Orbit-Signature` is `t=<unix seconds>,v1=<hex>`. The `v1` value is HMAC-SHA256, keyed with the persona's
secret, over the timestamp, a full stop, and the raw request body: `"<t>.<body>"`. For 24 hours after a rotation
the header carries a second `v1` value, made with the previous secret.

A receiver should:

1. read the raw body before parsing it (re-encoding the JSON changes the bytes);
2. reject the request if `t` is more than 5 minutes from its own clock, which blocks replays;
3. compute the HMAC and compare it, in constant time, with each `v1` value; accept the request if one matches;
4. answer 2xx quickly and do the work afterwards; use the envelope `id` to ignore duplicates.

`preview-person-payload` (`GET /api/v1/people/{id}/preview?item_id=…`) returns the exact body and headers of a
delivery, without the signature. `test-person` sends a real signed request and reports the status and latency.

### Go

```go
import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// VerifyOrbit reports whether header signs body with secret within tolerance.
func VerifyOrbit(header string, body []byte, secret string, tolerance time.Duration) bool {
	var ts string
	var sigs []string
	for _, p := range strings.Split(header, ",") {
		k, v, _ := strings.Cut(strings.TrimSpace(p), "=")
		switch k {
		case "t":
			ts = v
		case "v1":
			sigs = append(sigs, v)
		}
	}
	sec, err := strconv.ParseInt(ts, 10, 64)
	if err != nil || time.Since(time.Unix(sec, 0)).Abs() > tolerance {
		return false
	}
	m := hmac.New(sha256.New, []byte(secret))
	m.Write([]byte(ts + "."))
	m.Write(body)
	want := hex.EncodeToString(m.Sum(nil))
	for _, s := range sigs {
		if hmac.Equal([]byte(s), []byte(want)) {
			return true
		}
	}
	return false
}

func handler(secret string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
		if err != nil || !VerifyOrbit(r.Header.Get("Orbit-Signature"), body, secret, 5*time.Minute) {
			http.Error(w, "bad signature", http.StatusUnauthorized)
			return
		}
		w.WriteHeader(http.StatusNoContent) // then handle the item asynchronously
	}
}
```

### Node

```js
import crypto from "node:crypto";

// verifyOrbit(header, rawBody: Buffer, secret) -> boolean
export function verifyOrbit(header, rawBody, secret, toleranceSec = 300) {
  const parts = (header ?? "").split(",").map((p) => p.trim().split("="));
  const t = parts.find(([k]) => k === "t")?.[1];
  const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!t || Math.abs(Date.now() / 1000 - Number(t)) > toleranceSec) return false;
  const expected = crypto.createHmac("sha256", secret).update(`${t}.`).update(rawBody).digest();
  return sigs.some((s) => {
    const got = Buffer.from(s, "hex");
    return got.length === expected.length && crypto.timingSafeEqual(got, expected);
  });
}

// Express: keep the raw body for verification.
// app.post("/orbit", express.raw({ type: "application/json" }), (req, res) => {
//   if (!verifyOrbit(req.get("Orbit-Signature"), req.body, process.env.ORBIT_WEBHOOK_SECRET)) return res.sendStatus(401);
//   res.sendStatus(204);
//   const event = JSON.parse(req.body); // event.id, event.item …
// });
```

## Secrets at rest

Orbit encrypts signing secrets and header values with AES-256-GCM, using `secrets.key`. Set the key with
`ORBIT_SECRETS_KEY` (32 bytes, base64 or hex) or with `secrets.key_file`. If neither is set, Orbit generates a key
on first start and keeps it in `orbit.secret-key` next to the database, with mode 0600. Back that file up with the
database: Orbit does not start without it once secrets are stored. See
[a lost secrets key](security.md#a-lost-secrets-key).

A secret that the key could not read already before an upgrade from 0.4 or older stays unreadable, and deliveries fail
with "the persona's secrets could not be read". Rotate that persona's secret and set its `headers` again.
