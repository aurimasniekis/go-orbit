# Architecture decisions

The decisions that shape Orbit and are expensive to change. Each entry gives the decision, the reason and the
alternative that was rejected. Day-to-day choices (a colour, a default) are not listed. Where the working notes
recorded no explicit alternative, the entry names the option that the decision rules out.

Contracts that follow from these decisions are in [`contracts/`](contracts/core-api.md).

## Shape of the system

### One binary, SQLite, embedded UI
**Decision.** Orbit is one static Go binary (`CGO_ENABLED=0`, `modernc.org/sqlite`) that serves the API, the
embedded React UI and the background jobs. One writer connection and a read pool, WAL mode.
**Why.** It is a personal app for one household. One file to deploy and one directory to back up.
**Rejected.** A separate database server and a separately hosted front end: more moving parts with no benefit at
this scale.

### Conventions copied from sibling projects, not imported
**Decision.** The skeleton (config, migrator, API layer, auth, MCP dispatch) was copied from the author's earlier Go
project and adapted. Nothing is imported from it.
**Why.** Those packages are `internal/` in their own modules, and a copy can diverge where Orbit needs it to.
**Rejected.** The engineering choices of an earlier generated system prompt, and a shared library extracted before
there were two stable users of it.

### Storage conventions
**Decision.** Tables are `STRICT`. Timestamps are integer Unix milliseconds in UTC. Ids are prefixed ULIDs
(`itm_`, `viw_`, `att_`, …) and the prefixes are public contract. Mutable rows carry `revision`, exposed as
`ETag` / `If-Match`. Migrations are append-only SQL files with timestamp names.
**Why.** Type errors surface at write time, ids are sortable and self-describing in logs, and concurrent edits are
detected rather than lost.
**Rejected.** Text timestamps, opaque UUIDs, last-write-wins updates, an ORM or generated query layer.

### Every mutation is one transaction through a service
**Decision.** A change validates, checks `If-Match`, writes, then records the audit entry, the change-feed row and
the outbox event, all in one transaction. HTTP handlers only translate.
**Why.** An audit entry, a live update and an event exist exactly when the change committed. No dual-write gaps.
**Rejected.** Publishing events or audit entries after commit from the handler.

### The audit log is a hash chain that starts empty
**Decision.** Entries are appended with go-x auditchain in the change's transaction; a failure that belongs to no
change (a failed sign-in, a denied token call) gets a transaction of its own. `audit.Record` takes a `*store.Tx`, so
an append outside one does not compile: two such appends read the same head and one entry is lost. The upgrade starts
an empty chain and drops the old table; the copy made before it keeps the old entries. `orbit admin audit verify`
checks the chain. Details stay unsealed, and nothing is pruned.
**Why.** An edited, deleted or reordered entry shows. Imported entries would look covered by the chain although
nothing vouches for what happened to them before.
**Rejected.** Importing the old entries; keeping them in a second, read-only table; a keyed or externally anchored
chain (the head is printed for the operator to keep).

### Write transactions may run twice
**Decision.** Writes go through one function, `store.DB.Tx` (go-x sqlitedb). It takes the write lock at the start and,
when SQLite reports the database busy, rolls back and runs the function again, three attempts in all so that a request
ends before the HTTP write timeout. A transaction body therefore resets whatever it hands to its caller, and does
logging and other outside effects in `tx.AfterCommit`.
**Why.** Another process (a backup, `orbit admin`) can hold the lock for a moment; the request should succeed, with one
audit row, one change and one event.
**Rejected.** Returning the busy error to the client, and `BeginTx` on the writer, which takes the lock only at the
first write.

### Explicit feature wiring
**Decision.** Feature slices are wired from one ordered `features` list in `internal/app/wire.go`. Each entry names
the slices it needs, and a check rejects a wrong order.
**Why.** An earlier version registered slices from `init()` functions, so wiring order followed file names. A file
had to be named `promote.go` to run after another one.
**Rejected.** `init()` registration.

## API and MCP

### One declaration per operation
**Decision.** Every API operation is declared once as an `api.Op` with one permission and an MCP class (read,
write, destructive, or none for browser-only operations). The OpenAPI document and the MCP tools are generated from
that registry. A tool call is dispatched in-process through the same router as an HTTP request.
**Why.** MCP parity with the UI is structural, not a promise: validation, permissions, rate limits and audit are the
same code. A test fails when an operation has no MCP class.
**Rejected.** A hand-written MCP server beside the API, which drifts.

### Errors are problem documents
**Decision.** Every API error is `application/problem+json` with a stable `code`, `detail`, `errors` and Orbit's own
members (`request_id`, `position`, `expressions`, `current_etag`, `retry_after_seconds`) at the top level, whoever
raises it: an operation, huma, the router, the middleware or a plain handler. `api.Error` holds the status itself, so
go-x never maps a code to another status. MCP tool errors keep their own shape,
`{"error":{code,message,status,details,request_id}}`.
**Why.** It is the standard format and go-x builds it. Assistants read tool results, not HTTP bodies, so nothing is
gained by changing those.
**Rejected.** `humakit.Install`, which turns malformed JSON into 422 and an unavailable dependency into 500. Sending the
old envelope beside every problem: only `csrf_invalid` has it, because an old web UI tab drops a queued offline change
when it cannot read that code.

### Assistant-shaped tools are ordinary operations
**Decision.** `capture`, `find_items` and `attach` are API operations with friendly tool names, not separate
hand-written tools.
**Why.** Generated CRUD tools are awkward for an assistant's most common actions, but a second code path would
break the one-declaration rule.
**Rejected.** Special MCP-only handlers.

### MCP accepts tokens only
**Decision.** `/api/v1/mcp` refuses browser sessions. Operations whose result would let an assistant act as the
user elsewhere are not tools: subscribing to push, creating a Telegram link code, rotating a persona's secret. A
persona created over MCP is returned without its secret.
**Why.** An assistant must always act with explicit, limited grants, and a secret must not enter its context.
**Rejected.** Letting a session cookie drive MCP; returning one-time secrets in tool results.

### OAuth access tokens for MCP, bound to the MCP resource
**Decision.** Amends "MCP accepts tokens only": with `mcp.oauth.enabled`, `/api/v1/mcp` also accepts OAuth 2.1
access tokens (authorization code with PKCE; Orbit is both authorization server and resource). Such a token is valid
only for the MCP resource, whose URL derives from `http.public_url`, never from the request host. It is opaque and
stored as a hash, like API tokens and sessions. The auth middleware is the only place that accepts one: on
`/api/v1/mcp` itself and on the API requests that endpoint dispatches in-process for the same grant (tool calls);
anywhere else it is not a credential. Lifetimes: access 1 hour, refresh 30 days idle, a grant at most 90 days;
refresh tokens rotate and a reused one revokes the grant. The user picks the permissions on the consent page, which is
always shown and pre-selects what that user granted the same client before. What an app may be offered is the
configurable `mcp.oauth.scopes` (default `items.read`, `items.write`, `settings.read`); `users.manage`,
`tokens.manage`, `audit.read`, `settings.write` and root are never grantable and config validation refuses them.
Redirect hosts are configurable (`mcp.oauth.redirect_hosts`; empty accepts any https host). Clients are dynamically
registered, described by a metadata document, or static (created by an admin, public or with a client secret, stored
as a hash and checked in constant time). A metadata document (an https `client_id`, as ChatGPT uses) is fetched at
authorization time through the network policy (public addresses only, https, no redirects, 5 s, 16 KiB), must name
itself as `client_id` and allow the public-client method `none`, and is cached per its HTTP headers clamped to
5 minutes-24 hours; a transient refetch failure keeps a copy younger than 24 hours. Its redirect URIs outside
`mcp.oauth.redirect_hosts` are dropped. An administrator's password reset or disabling an account disconnects the
user's apps; the user's own password change does not. Existing `orb_` API tokens work as before, and OAuth is off by
default.
**Why.** ChatGPT and other assistants connect with a sign-in and consent, not a pasted token. Opaque hashed tokens in
the same database keep revocation immediate with no signing keys. Refusing `tokens.manage` stops an app from minting
long-lived tokens that escape OAuth revocation. The id prefixes `ocl`, `oag`, `oat` and the secret prefixes `orb_at_`,
`orb_rt_`, `orb_cs_` (redacted from logs) are public contract. The storage is described in
[The OAuth server is go-x auth/oauth](#the-oauth-server-is-go-x-authoauth).
**Rejected.** JWT access tokens; skipping consent for a known client; letting an app hold `tokens.manage`; leaving
the audience check to each caller of the token lookup.

### Static OAuth clients are managed by administrators
**Decision.** An administrator (`users.manage`) creates, reads, changes, rotates and deletes static OAuth clients
through `/api/v1/oauth/clients` or `orbit admin oauth-client`; create, change, rotate and delete need a recent sign-in. A
static client has a name, exact redirect URIs (the same rules as every client, including `mcp.oauth.redirect_hosts`),
its own scopes (a subset of `mcp.oauth.scopes` that includes `items.read`; narrowing them applies to existing
connections at their next call) and is public or confidential, fixed at creation. Orbit generates a confidential
client's secret (`orb_cs_` and 32 random bytes), returns it only from create and rotate, and stores its hash and last
four characters. These operations are not MCP tools. Ids (`ocl_`) are stable, so a Terraform resource can manage
them.
**Why.** An operator can pre-register a known app, with fewer permissions than the allowlist, without opening
dynamic registration; a secret chosen by a person or kept in Terraform configuration would be weaker and leak more
easily than one Orbit generates and shows once.
**Rejected.** Accepting a client secret from the caller; exposing client management to MCP, where a secret would enter
an assistant's context; changing a client between public and confidential in place.

### OAuth hardening details
**Decision.** (1) Only the MCP endpoint sends `WWW-Authenticate`; an OAuth access token on another API route is
anonymous there and gets the plain `401` error body without the header, and `error="invalid_token"` is sent only for a
refused Bearer token, not for other schemes. (2) The MCP endpoint is recognised by its exact path and an empty or equal
`RawPath`, because the router matches on `RawPath`. (3) Tool `securitySchemes` are declared in `_meta` only: go-sdk
v1.8.0's `Tool` has no field for a top-level one and Orbit does not rewrite its responses; revisit when the SDK adds it.
(4) A token response, a refresh's accepted `scope` and the connected-apps list show the connection's permissions
narrowed by the allowlist, the client's scopes and the role. (5) A consent remembers what the user granted and what
they left unticked (`oauth_consents.declined`), so a later request pre-selects remembered scopes plus newly
requested ones that were never declined. (6) Failed client authentications are counted per (client, address) at 10 a
minute, apart from the per-address request limit; successes cost nothing. (7) The caps on unconnected dynamic and
metadata document clients evict the oldest one older than 15 minutes instead of refusing, count and insert in one
transaction, and metadata document clients are also capped per host (5, keyed on the exact host name: subdomains count separately and the overall cap bounds them). A metadata refresh that changes redirect URIs
drops undecided requests, as changing a static client does, and both write the same `oauth.client.update` audit
detail. (8) The binding cookie of a request is cleared when it is decided.
**Why.** Each closes a way for an app or a stranger to widen what a token reaches, to starve legitimate clients of
the registry, or to loop a client against a consent page.
**Rejected.** A `WWW-Authenticate` header on every 401 (it advertises MCP's OAuth to unrelated routes); storing
declines in the browser; one global failure limiter (one address could lock a client out for everyone).

### Idempotency keys on creates
**Decision.** `create-item` and `capture-item` accept an `Idempotency-Key`. The same key from the same principal
within 24 hours returns the original item; a different request with that key is a conflict.
**Why.** Assistants and the offline queue retry. A retry must not create a second item.
**Rejected.** Deduplicating by scanning recent items for a client marker, which the offline queue did first.

### Authorisation before the body
**Decision.** Authentication and the permission check run before the request body is read. A 5xx answer is generic;
the cause is logged with the request id.
**Why.** An unauthenticated caller cannot make the server parse large bodies or learn internals from errors.
**Rejected.** Checking permissions inside handlers.

## Data model

### Labels are JSON on the item plus index tables
**Decision.** An item stores `labels` and `tags` as JSON. Index tables (`item_labels`, `item_tags`,
`item_mentions`) are kept in step in the same transaction.
**Why.** The JSON is the natural shape for "base fields plus custom fields". The index tables give fast filters,
facets and autocomplete.
**Rejected.** A fixed schema of typed columns, and JSON alone with `json_extract` scans.

### Label keys define custom fields
**Decision.** A `label_keys` row gives a key its display name, type, ordered values and colours. A key is created
automatically as text on first use.
**Why.** A group header must read "High", in the right colour and order, not `urgency=high`.
**Rejected.** Requiring a schema before a label can be used, which defeats quick capture.

### Smart views are rows
**Decision.** Inbox, Today, Upcoming and Anytime are seeded `system` rows in `views`. Their presentation is stored
per user; their filter is shared.
**Why.** One engine serves built-in and custom views. Per-user presentation stops one person's layout switch from
changing everyone's view.
**Rejected.** Hard-coded smart views in the UI.

### An item is a task or a note
**Decision.** `items.kind` is `task` or `note`. A note is never done or in progress; every write path refuses it in
the item service. The built-in Today view shows a note on its own day only and Anytime leaves notes out; the
migration changes each of those filters only while it is still the seeded text.
**Why.** "No checkmark" describes the item, so it holds in every view, in search, in notifications and over MCP.
**Rejected.** A view option that hides the checkmark (the item could still be completed everywhere else) and a
reserved label (a typo would change behaviour).

### Finishing a repeating item creates the next one
**Decision.** A repeating item is an ordinary item with a rule (`repeat`). Finishing or skipping it creates the next
item in the same transaction, linked by `repeat_prev_id`, which a unique index keeps to one next item. The pattern is
counted from the item's dates when the rule was saved (`repeat_anchor`) and the slot it gave each item
(`repeat_slot`), not from the current due date, though the current date is never given again. Whether an all-day item finished late also covers today's slot is the server setting `repeat.all_day_late`,
`next` (covered) by default. Missed slots give one next item, on the next future slot. The next item's
attachments are new rows that name the same stored files; the purge removes a file with its last row. Reopening deletes
the next item only if nobody has touched it ([core-api.md](contracts/core-api.md#repeating-items)).
**Why.** Each occurrence is a real item, with its own history, reminders, notes and calendar event, so lists, filters,
views and assistants need nothing new. One transaction and one index mean that no path can lose or double an occurrence.
An anchor avoids drift (31 January, 28 February, 31 March) and lets one occurrence be moved by hand. Sharing files
costs no space for a file that is carried along for years.
**Rejected.** Moving the date of one everlasting item, which loses the history; creating occurrences ahead of time or by
a timer, which piles up what was missed; RRULE text, which allows far more than the UI can explain and cannot say
"counted from when it was done"; copying the files.

### The Inbox is "not triaged yet"
**Decision.** An item is in the Inbox while `triaged_at` is empty. Items from an assistant, Pulse, Telegram or the
API start untriaged; items from the browser start triaged.
**Why.** Anything a machine created waits for a human look.
**Rejected.** An `inbox` status, which would collide with the item's real status.

### Visibility by ownership, household and mentions
**Decision.** An item is visible to its owner, to everyone when it is `household`, and to a person it mentions. A
mention grants read and write for as long as it lasts.
**Why.** Enough for a family without a sharing model to administer. Roles are `admin` and `member` with permission
strings.
**Rejected.** Per-item access lists and a policy engine.

## Filters and capture

### Filters compile to SQL for a fixed subset
**Decision.** View filters use expr-lang syntax. `internal/query` parses the expression and walks the syntax tree
into a parameterised SQLite `WHERE`. Anything outside the subset is a 422 with a position.
**Why.** Predictable performance and clear errors. The parameters are never interpolated.
**Rejected.** Evaluating the expression per row in Go, and a custom query syntax.

### A missing value never compares true
**Decision.** A comparison with a missing value is false, `!=` included. `!(x == y)` is the complement.
**Why.** One rule for every operator. `due_at < now()` must not match items without a due date, and `!=` follows
the same rule rather than being a special case.
**Rejected.** Treating `!=` as "not equal or missing", which an earlier build did for labels.

### Grouping in the browser
**Decision.** The server filters and sorts by one field. The browser groups the fetched list and applies extra sort
rules.
**Why.** View sizes are personal scale, and one fetched list keeps every layout consistent.
**Rejected.** Server-side grouping endpoints per layout.

### The capture grammar exists twice
**Decision.** The token grammar (`key=value`, `#tag`, `@mention`, URL) is implemented in TypeScript and in Go. Both
run one shared vector file, `testdata/parse-vectors.json`.
**Why.** Live highlighting needs it in the browser; `capture`, Telegram and Pulse need it on the server.
**Rejected.** A single server-side parser, which would mean a round trip per keystroke.

### Natural-language dates in the browser only
**Decision.** Date phrases are parsed by the web composer. Server callers send structured times.
**Why.** One date parser, in the place that knows the user's locale and timezone.
**Rejected.** A second date parser in Go that would disagree with the first.

## Location

### No geofencing
**Decision.** Items carry a `place`. The API answers "what is near here" (`near=lat,lng,radius_m`). An assistant
that knows the user's location asks.
**Why.** An iOS PWA cannot geofence in the background. The owner's assistant already knows the location.
**Rejected.** A native wrapper for background location, and server-side tracking of devices.

## Events, rules and webhooks

### Outbox for events
**Decision.** Events are written to an outbox in the change's transaction and published to Pulse afterwards, in
commit order, with the same event id on every retry. go-x outbox publishes by creation time, so an event is never
stamped earlier than one that already waits. Subjects are `evt.orbit.<entity>.<action>.<id>`, types
`orbit.<entity>.<action>.v<N>`.
**Why.** An event exists exactly when its change committed, and a Pulse outage never blocks a request.
**Rejected.** Publishing inside the request.

### Notes stay out of events by default
**Decision.** Item events carry identifiers, states, titles, labels and tags. `body_md` is included only when
`events.pulse.include_body` is true.
**Why.** The bus stores payloads in plain form.
**Rejected.** Full item payloads on the bus by default.

### Inbound rules: durable, idempotent, per user, no self-loop
**Decision.** A rule subscribes with a durable consumer (one per distinct subject), is idempotent on the event id,
runs as the user who created it, and may not subscribe to `evt.orbit.>`.
**Why.** Rules create items, so an event must not be missed or applied twice, visibility must apply, and Orbit must
not react to itself.
**Rejected.** Ephemeral subscriptions, a shared system identity for rules.

### A sandbox for rule expressions
**Decision.** Rule expressions run in Orbit's own expr-lang setup: builtins off except an allowlist, a node limit,
a memory budget, a 100 ms timeout, step checks and bounded concurrency. Errors fail closed.
**Why.** A rule runs on untrusted event payloads. Pulse's own engine is not importable.
**Rejected.** The default expr-lang environment.

### Webhook personas: signed, at-least-once, once per mention
**Decision.** Mentioning a persona queues a POST of the item, signed `t=…,v1=…` with HMAC-SHA256. Delivery is at
least once with backoff and a dead-letter state; receivers deduplicate on the envelope id. A persona fires once per
mention. The previous secret keeps signing for 24 hours after a rotation.
**Why.** Receivers can verify origin and freshness, and a rotation does not need a synchronised switch.
**Rejected.** Unsigned webhooks, and firing on every edit.

## Notifications

### One notification outbox for all channels
**Decision.** A fired reminder or a mention enqueues one row per channel and target in the same transaction. One
drainer claims rows under a lease and records outcomes only while it holds the claim.
**Why.** A notification is neither lost nor sent by two workers, and a slow channel does not block another.
**Rejected.** Sending from the reminder ticker directly.

### Push subscriptions and link codes are browser-only
**Decision.** Subscribing a device and creating a Telegram link code need a browser session. Push endpoints must be
on a known push service or in `push.allowed_hosts`.
**Why.** Both give the holder the user's notifications or identity. An endpoint is a URL the server will call.
**Rejected.** Exposing them to tokens and MCP.

### Telegram defaults to long polling
**Decision.** `telegram.mode` is `polling` unless set to `webhook`.
**Why.** Polling needs no public address and no extra secret, which suits a home server.
**Rejected.** Webhook-only operation.

## Calendar

### One way, Orbit to calendar
**Decision.** Promoting an item writes an event; later item changes update it; Orbit never reads the calendar.
CalDAV and Google are two implementations of one provider interface.
**Why.** Two-way sync is a much larger problem (conflicts, recurrence, deletions). One direction covers "put this on
my calendar".
**Rejected.** Two-way sync. It is parked, not ruled out.

### CalDAV credentials go to the entered origin only
**Decision.** The password is sent only to the scheme, host and port the user entered. Discovery that leaves that
origin stops with an error.
**Why.** A hostile or misconfigured server must not be able to redirect a password elsewhere.
**Rejected.** Following discovery redirects freely.

## Security

### Sign-in by username; sessions on the server
**Decision.** Username and password (Argon2id), TOTP with single-use codes and recovery codes, optional OIDC linked
by issuer and subject, server-side sessions in a `__Host-` cookie, CSRF by origin and token, re-authentication for
sensitive actions.
**Why.** The copied auth code uses usernames and already had these properties. Server-side sessions can be revoked
at once.
**Rejected.** E-mail as the identifier, stateless JWT sessions, linking OIDC accounts by e-mail.

### Single sign-on is go-x auth/oidc
**Decision.** The flow, the token checks and the pending-sign-in table are go-x's `auth/oidc` and `auth/sqlstore`;
linking, provisioning and sessions stay Orbit's. The configured issuer may be on a private or loopback address and may
name endpoints on another site. Its requests use go-x's `netpolicy` directly: link-local and metadata addresses are
refused, redirects and proxies are not used. Pending sign-ins are stored as digests, the PKCE verifier sealed. Their table is
created by an Orbit migration that holds go-x's statements as `sqlstore.SchemaFor` returns them (drift-tested), and
every start checks it with `sqlstore.Verify`.
**Why.** The library bounds every request, checks `iss` and `at_hash`, and keeps nothing replayable in the database.
The issuer is the operator's choice, unlike the addresses users type, and Google's endpoints are on another site.
**Rejected.** go-x's public-addresses and same-site defaults, which break internal providers and Google.

### Browser sessions are go-x auth/session
**Decision.** Create, check, confirm, replace, end and purge are go-x `auth/session` over `auth/sqlstore`; the user's
current state, roles, required enrolment and break-glass stay Orbit's, and so does the HTTP middleware (bearer tokens,
loopback origins, CSRF per operation). The stored digest is a plain SHA-256 of the cookie value, for good, like the API
tokens'. The table is `sqlstore.SchemaFor`'s plus a foreign key to `users` (drift-tested).
- Only the second factor at sign-in replaces a session (new cookie, ID and CSRF token). Confirming the password or a code,
  changing the password and enrolling an authenticator, also a required one, keep it.
- The cookie of a refused session is left alone. Only signing out clears it.
- A session that cannot be looked up is a server error, not a refusal.

**Why.** Every signed-in browser stays signed in across the upgrade. A cookie seen before the second factor is worthless
after it, while other tabs, upload links and calendar connections, which name the session, survive a confirmation. An answer
to a request that was sent with the old cookie can arrive after the new cookie: clearing it there would sign the user out.
**Rejected.** go-x's default hasher, which refuses every existing cookie; replacing the session at every confirmation;
clearing the cookie on refusal, which saves a lookup per request of a signed-out browser and has that race; accepting the
CSRF tokens of 0.5 for a while, which needs a secret in a column that is not meant for one.

### API tokens are go-x auth/token
**Decision.** Issue, check, list and revoke are go-x `auth/token` over `auth/sqlstore`; grants, root, the limit to the
creator's permissions and the owner's current role stay Orbit's, as the token's scope. The format stays
`orb_<public id>_<secret>` (`token.NewPublicIDFormat`), and the stored digest is a plain SHA-256 of the whole value
(`token.WithHasher`), for good. The table is `sqlstore.SchemaFor`'s plus a foreign key to `users` (drift-tested).
**Why.** Every issued token keeps working. The secret is 256 random bits, so domain separation or a key would add
nothing, and a token without expiry would keep the old hasher needed forever.
**Rejected.** go-x's default hasher, which refuses every existing token, and a second hasher for new tokens only.

### The OAuth server is go-x auth/oauth
**Decision.** Clients, authorization requests, codes, connections and tokens are go-x `auth/oauth` records in go-x's own
tables (`auth_oauth_*`, from `auth/sqlstore`), with foreign keys added so that a deleted user or client takes its
connections along. go-x checks codes, PKCE, refresh rotation and reuse. Orbit keeps the consent page and its browser
binding (`oauth_request_bindings`), remembered consents, the kinds and details of clients (`oauth_client_details`), what a
connection may do now, and the audit entries. Every change is one transaction with its audit entry; a refusal by go-x
is committed, because it may have ended a connection, and only an error or a refusal by Orbit rolls back.

Dynamic registration and metadata documents stay Orbit's code. go-x gives clients that register themselves ids of its own
format and does not store metadata document clients, while Orbit lists both, with `ocl_` ids, caps and evicts them, and
drops a client's open requests when its document changes.

Accepted differences: go-x keeps ended connections for a day, not 30. A used code that is presented again with the wrong
verifier, client or redirect URI is refused but does not end the connection; with the right ones it does. The stored
reasons are `code_reuse` and `refresh_reuse`; the audit entry still says `reuse`. Client secrets are checked by Orbit
first, which knows the registered method and audits failures, and again by go-x with the token request, so go-x never
answers 429 where Orbit answers 401; Orbit's own limit of failed authentications does.
**Why.** The protocol rules are reviewed and tested once, for every application that uses go-x. The upgrade can copy
every row because the tokens' format and digest are the same.
**Rejected.** Importing open requests and codes (they live for minutes and have another format); a layer that translates
between go-x's client ids and Orbit's.

### Rate limits count before they check
**Decision.** A password or TOTP attempt consumes the budget before the secret is verified; a success gives it back.
**Why.** Counting after the check let parallel requests exceed the limit.
**Rejected.** Counting failures afterwards, and account lockouts, which let an attacker lock a user out.

### One outbound network policy
**Decision.** Every request to a user-supplied address goes through `internal/platform/netpolicy`: public addresses
only, checked on the resolved address at connect time, redirects re-checked. `webhooks.allowed_cidrs` and
`calendar.allowed_cidrs` open private ranges for one purpose each and never open link-local or metadata addresses.
The address rules are go-x's `netpolicy`; the listed ranges map to its `PrivatePrefixes`, never to `AllowPrefixes`,
which would open metadata addresses too.
**Why.** Checking at connect time also covers DNS rebinding and redirects. Separate allow-lists keep a LAN bot from
widening what a calendar account can reach.
**Rejected.** Validating the URL once when it is saved, and one global allow-list.

### Secrets are sealed, hashed or kept out
**Decision.** Secrets Orbit must read back, authenticator secrets included, are sealed with AES-256-GCM by go-x
`keyring`: one data key per purpose, stored in the database and wrapped by `secrets.key`. Secrets it only verifies
are hashed. Operator secrets come from the environment or a file, never the YAML file or the command line. When no
key is configured, one is generated beside the database. A start with another key than the stored secrets' is refused.
On the upgrade from 0.5 and older, the database file is rewritten with `VACUUM`, which needs up to twice
its size in free disk space. A failed `VACUUM` is warned about and tried again at the next start; it does not stop the
server.
**Why.** A database copy alone does not reveal third-party credentials or authenticators, and a first start needs no
setup. Refusing a wrong key keeps new values from being sealed with a key that the old ones do not have.
**Rejected.** Plain storage, refusing to start without a configured key, and relying on `secure_delete` during the
conversion, which leaves what was deleted or replaced before it in the file.

## Front end

### Hand-owned components and semantic tokens
**Decision.** Components are hand-owned on Radix and Tailwind v4, themed only through semantic tokens in
`web/src/styles/tokens.css`. TanStack Router, Query, Store, Form and Table. Dark theme only, with a token structure
that leaves room for a light one.
**Why.** The UI is the product; a component library's look would have to be fought. Tokens keep contrast fixes in
one place.
**Rejected.** A ready-made component kit.

### The PWA is the mobile app
**Decision.** The iOS app is the installed PWA: service worker, web push, an offline write queue and a persisted
query cache. Mobile layouts are designed with the desktop ones.
**Why.** No App Store release to maintain for a personal tool.
**Rejected.** A native app or wrapper. The cost is the list of iOS limits in [pwa-ios.md](guides/pwa-ios.md).

### Offline writes are a queue of requests
**Decision.** Item changes made offline are stored as requests in IndexedDB and replayed in order, shared between
the page and the service worker under a lock. A stale edit is dropped with a notice.
**Why.** Replaying requests reuses the server's validation and conflict detection.
**Rejected.** Local-first sync with merge rules.

### Live updates carry no content
**Decision.** `GET /api/v1/watch` sends change notices (kind, id, action). The client refetches what a notice names.
Who is told is checked for each change against the user's role and the item's mentions at that moment, not when the
stream opened.
**Why.** Visibility is checked by the ordinary read path, so the stream cannot leak content.
**Rejected.** Pushing full objects over the stream.

### Icon style is one object next to the icon
**Decision.** How an icon is drawn (colour token or `#rrggbb`, quarter-turn rotation, horizontal and vertical flip)
is one `icon_style` object beside the `icon` name on views, view folders, label keys and people, stored as one JSON
column. Omitted on update, it is kept; sent, it replaces the whole style
([core-api.md](contracts/core-api.md#icon-style)).
**Why.** The icon name stays a plain, validated name that every existing client (the UI, MCP assistants, the
Terraform provider) keeps reading unchanged. One object is one optional Terraform nested attribute and one MCP
argument, avoids four new top-level fields per entity (and an `icon_color` next to a person's avatar `color`), and a
later field (an opacity, say) needs no migration. Keeping an omitted style lets older clients' full `PUT`s through
without wiping it. Size and inline alignment are left out: they belong to the place that draws the icon.
**Rejected.** Encoding the style in the icon string (`tabler:plane?rotate=90`), which breaks name validation and
every client that reads the name; separate `icon_color`/`icon_rotate`/`icon_flip` fields and columns.

## Parked

Not decided against; left out of this version: sub-items, S3-compatible attachment storage, a light
theme, HEIC and PDF thumbnails, two-way calendar sync, background geofencing through a native wrapper.
