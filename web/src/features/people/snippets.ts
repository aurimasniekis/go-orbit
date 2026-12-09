/** Receiver snippets from docs/guides/webhooks.md ("Verify the signature"), with the signing secret filled in once it is known. */
export const SECRET_PLACEHOLDER = 'whsec_…'

export type VerifyLang = 'go' | 'node'

const GO = `package main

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

func main() {
	http.Handle("/orbit", handler("{{SECRET}}"))
	_ = http.ListenAndServe(":8080", nil)
}
`

const NODE = `import crypto from "node:crypto";
import express from "express";

const SECRET = "{{SECRET}}";

// verifyOrbit(header, rawBody: Buffer, secret) -> boolean
export function verifyOrbit(header, rawBody, secret, toleranceSec = 300) {
  const parts = (header ?? "").split(",").map((p) => p.trim().split("="));
  const t = parts.find(([k]) => k === "t")?.[1];
  const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!t || Math.abs(Date.now() / 1000 - Number(t)) > toleranceSec) return false;
  const expected = crypto.createHmac("sha256", secret).update(\`\${t}.\`).update(rawBody).digest();
  return sigs.some((s) => {
    const got = Buffer.from(s, "hex");
    return got.length === expected.length && crypto.timingSafeEqual(got, expected);
  });
}

// Keep the raw body for verification.
express()
  .post("/orbit", express.raw({ type: "application/json" }), (req, res) => {
    if (!verifyOrbit(req.get("Orbit-Signature"), req.body, SECRET)) return res.sendStatus(401);
    res.sendStatus(204);
    const event = JSON.parse(req.body); // event.id, event.item …
  })
  .listen(8080);
`

export const VERIFY_LANGS: { id: VerifyLang; label: string; caption: string }[] = [
  { id: 'go', label: 'Go', caption: 'receiver.go' },
  { id: 'node', label: 'Node', caption: 'receiver.mjs' },
]

/** verifySnippet returns the receiver code for `lang`; without a secret it keeps a visible placeholder. */
export function verifySnippet(lang: VerifyLang, secret?: string): string {
  // A function replacer: the secret must never be read as a replacement pattern such as $&.
  return (lang === 'go' ? GO : NODE).replace('{{SECRET}}', () => secret || SECRET_PLACEHOLDER)
}
