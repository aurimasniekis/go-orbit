# Upgrading

An upgrade replaces the binary or the container image with a newer version ([install.md](install.md)). The steps
are the same for both.

## Upgrade

1. Read the [release notes](../../CHANGELOG.md) of the version you move to.
2. Take a backup while the server runs: `orbit backup <file>` ([backup.md](backup.md)). It contains the database,
   the generated secret key and the attachment files.
3. Stop the server.
4. Replace the binary, or the image.
5. Start it. `orbit serve` applies pending database migrations before it listens. Check `/readyz` on the management
   listener, or run `orbit healthcheck`.

Nothing answers, `/healthz` and `/readyz` included, until a long first start is finished (the backup copy, the
migrations and, from 0.5 and older, the `VACUUM`), so give an orchestrator that restarts unhealthy containers enough
time.

To apply migrations as a separate step, for example in a deployment job, run `orbit migrate`. It applies what is
pending and exits. It takes the same configuration as `serve` (`--config`, `--set`, `ORBIT_*`). Stop the server
first: `orbit migrate` refuses while one is running on the database.

**Orbit 0.4.1 and older hold no lock that says so. Stop such a server yourself before you run `serve`, `migrate` or
`demo` of the new version.** As a safeguard, on Linux and macOS both ask the operating system, when an upgrade is due, whether
another process has the database open. Any open connection counts, also a running `orbit backup` or a `sqlite3` shell.
`serve` and `demo` wait up to 30 seconds for it to close and then refuse; `migrate` refuses at once. The refused database is
not changed. A database that needs no upgrade is not checked. This is a check, not a lock: an older server that starts
right after it is not noticed, and it does not reach across machines on a network file system. **On Windows there is
no check**: an old server that still runs has its database upgraded under it.

With the Docker image, run it as a new container on the server's volume, with the same configuration (the names are
those of [install.md](install.md#docker)):

```shell
docker stop orbit
docker run --rm -v orbit-data:/data ghcr.io/aurimasniekis/orbit:dev migrate
```

`orbit admin` never upgrades an existing database. While migrations are pending, or the secrets of 0.5 and older are
not sealed yet, every `admin` command refuses and leaves the database as it is: upgrade with `serve` or `migrate` first.
This also holds for an `admin` command run in a new container from a newer image.

## What migrations do

- Migrations are append-only SQL files embedded in the binary. Each runs once and is recorded in the database.
- Before the first pending migration is applied to an existing database, Orbit writes a copy of the database to
  `<database.path>.pre-<version>.bak`, where `<version>` is that migration's number. Set
  `database.backup_before_migrate: false` to switch this off. The copy holds the database only, not the secret key
  or the attachment files, so it does not replace step 2.
- An existing copy with the same name is kept, not overwritten. Remove old `.pre-*.bak` files once the new
  version works, unless you keep one for its [audit history](#the-audit-history-starts-anew).

### From 0.5 and older: a new migrations table

Versions after 0.5 keep the list of applied migrations in a new format, with a checksum of each file. The first start
of the new version converts it, before it applies any new migration:

1. It checks the recorded migrations. A database that is newer than the binary, or that holds a migration the binary
   does not know, is refused and left as it was.
2. It writes a `.pre-<version>.bak` copy, unless `database.backup_before_migrate` is off, also when there is nothing
   else to apply; `<version>` is then the last applied migration. If that name is taken, a number is added
   (`.pre-<version>-2.bak`), so this copy is always made.
3. It renames the table `schema_migrations` to `schema_migrations_v0` and copies its rows into the new
   `schema_migrations`. The old table stays; do not delete it. A start that is interrupted here is finished by the
   next one.

### From 0.5 and older: stored secrets are sealed again

Versions after 0.5 seal stored secrets in a new format, with data keys that `secrets.key` protects
([security.md](security.md#secrets-at-rest)). The first start converts the secrets of webhook personas, calendar
accounts and web push. It also seals authenticator (TOTP) secrets, which 0.5 and older stored in the clear.
Authenticators, webhooks, calendars and push keep working.

- **Start the new version with the same `secrets.key`, `secrets.key_file` or `orbit.secret-key` as before.** With
  another key, or without one, it stops before it changes a secret. The migrations have run by then, so do not go back
  to the old version without restoring its backup; correct the key and start again.
- The `.pre-<version>.bak` copy is written first. If the migrations ran in an earlier start that made none, a
  `.pre-keyring.bak` copy is written instead. `database.backup_before_migrate: false` switches both off.
- An interrupted start is finished by the next one.
- The first start then rewrites the database file (`VACUUM`): 0.5 and older left replaced and removed text, such as
  authenticator secrets, in the file's free space. **This needs free disk space of up to twice the size of the
  database**, for a temporary copy in the temporary directory (`TMPDIR`, by default `/var/tmp` or `/tmp`) and for the
  new pages beside the database, in addition to the `.bak` copy. If it fails, for example because the disk is full or
  another process uses the database, Orbit starts all the same, logs `secrets.vacuum_failed` and tries again at each
  start until it succeeds. Until then the old secrets can still be read in the database file.
- A value that the key cannot open stays as it is, with the warning `secrets.unreadable` in the log.
- The `.bak` copies, and backups made by 0.5 and older, still hold authenticator secrets in the clear. Delete the
  copies once the new version works (but see [the audit history](#the-audit-history-starts-anew)), and keep older
  backups private.

### From 0.5 and older: events and live updates

Two migrations rebuild the event outbox and the change feed, after the `.pre-<version>.bak` copy. Nothing needs to be
done:

- Events that wait for Pulse are published after the upgrade, in the same order and with the same ids. An event that was
  sent just before the old version stopped, and not yet recorded as sent, is sent again with its id; Pulse drops the
  repeat within its deduplication window. Failed events are kept.
- Queued webhook deliveries are not touched: body, event id and signature stay the same.
- Open tabs reconnect and catch up on what changed during the upgrade. A tab still on the 0.5 web UI keeps getting live
  updates until it is reloaded.

### The audit history starts anew

The audit log is now a hash chain ([security.md](security.md#audit-log)). The upgrade creates an empty one and drops
the old audit log. **The old entries are not imported**: after the upgrade the API, MCP and the web UI list only what
happened since.

- The `.pre-<version>.bak` copy written before the upgrade keeps the old entries, in its table `audit_log`. **If you
  need that history, keep the copy**, or a backup made before the upgrade: deleting it deletes the history. Store it
  privately; a copy of a database of 0.5 or older holds authenticator secrets in the clear (above).
- With `database.backup_before_migrate: false` no copy is written. Back up first, or the old entries are gone.
- To read them, open the copy with the `sqlite3` shell: `SELECT * FROM audit_log ORDER BY id`. Do not start a server
  on the copy to do this: the new version would upgrade it.

### From 0.5 and older: API tokens

API tokens move to the table of go-x `auth/token`. Every token keeps its value, id, prefix, grants and expiry, so
nothing has to be issued again, and revoked tokens stay revoked. If you go back to a backup made before the upgrade,
tokens revoked since then work again: **revoke them again** after the restore. Tokens created since then are lost.

### From 0.5 and older: signed-in browsers

Sessions move to the table of go-x `auth/session`. Browsers stay signed in, with the same session and the same time left; a
sign-in that waits for its code can be finished; ended sessions stay ended. **The CSRF token of every session changes
once.** A tab that is open during the upgrade can have a change refused ("your session changed since this page loaded")
until it has fetched the new token. Where the sidebar or the More page is shown, that happens within a minute while the
tab is visible: try again. On a phone's other screens, and on the page waiting for the sign-in code, you may have to
reload the page. Changes queued offline are retried on their own.

If you go back to a backup made before the upgrade, sessions ended since then work again until they expire: **end them
again** under Settings → Security.

### From 0.5 and older: connected apps

Apps connected with OAuth stay connected, and administrator-created clients keep their client ID and secret. You don't
have to reconnect anything.

- A connection request that is open during the upgrade has to be started again from the app.
- Keep `http.public_url` as it is. Connections belong to that address.
- Revoked and expired connections are now removed after a day instead of 30 days. The audit log keeps the record. An app
  that registered itself or uses a metadata document, and that someone had approved, is still kept for 30 days after its
  last use, with the remembered permissions.

If you go back later, read [what that does to connected apps](#going-back).

### From 0.5 and older: single sign-on

Versions after 0.5 sign in through go-x `auth/oidc`. Linked identities keep working: they are still looked up by the
provider's issuer and subject, so keep `auth.oidc.issuer` as it is. A sign-in that is in progress during the upgrade
has to be started again.

**If single sign-on is your only way in (`auth.password_login: false`), check these before you upgrade.** If one of
them does not hold, nobody can sign in afterwards; [break-glass](security.md#break-glass) lets one administrator back in
with a password, if that account has one (`orbit admin set-password`).

- **Client authentication.** Orbit uses `client_secret_basic`, and `client_secret_post` only when the provider's
  discovery document offers post and not basic. 0.5 tried both. A client registered as post-only at a provider that
  advertises both is now refused: allow `client_secret_basic` for it.
- **Post-only client, no method advertised.** If the discovery document has no
  `token_endpoint_auth_methods_supported`, Orbit uses `client_secret_basic`. A client registered as post-only is then
  refused: allow `client_secret_basic` for it.
- **Special characters in the client ID or secret.** With `client_secret_basic` Orbit form-encodes both before it puts
  them in the header, as the OAuth 2.0 specification says. A provider that does not decode them refuses a value with
  other characters: allow `client_secret_basic` and use a secret made only of letters, digits, `-`, `_` and `.` (the
  client ID too, if it has special characters).
- **`http.public_url`** must be https, or http on `localhost`, `127.0.0.1` or `[::1]`. With OIDC enabled and another
  http address, `orbit serve` does not start and `orbit config check` reports it; `migrate`, `backup`, `restore`,
  `admin` and `serve --break-glass-admin` still run. To get in before the address is fixed, start with
  `--set auth.oidc.enabled=false`, and add `--set auth.password_login=true` if password sign-in is off.
- **Signatures.** ID tokens must be signed with RS256, ES256 or EdDSA.
- **No proxy.** `HTTP_PROXY` and `HTTPS_PROXY` are not used for requests to the provider.
- **No redirects.** The discovery, key set and token addresses must answer directly.
- **Clocks.** Orbit's clock and the provider's may differ by 30 seconds at most. The ID token needs `iat`, and `azp`
  when it names several audiences.
- **Addresses.** Link-local and cloud metadata addresses are refused. Private and loopback addresses work, and so do
  endpoints on another site than the issuer's. With an https issuer every endpoint must be https; with an http issuer,
  plain http is allowed to the issuer's host only.
- **Provider outages.** After a failed discovery, sign-in stays unavailable for up to 10 seconds after the provider is
  back. A discovery document that was read is fetched again after an hour.

### From 0.5 and older: `?`, `#` or `%` in `database.path`

Versions after 0.5 refuse such a path ([configuration.md](configuration.md#database-path)). If yours has one, your data
is not in the file the path names: move it as described there before you start the new version.

## Going back

Going back always means restoring a backup made before the upgrade. An older binary refuses to start on a database
with a migration it does not know. Version 0.5 and older cannot use a database whose migrations table was converted
(see above) either, and may not notice at once: do not start them on it. To go back to the older version:

1. Stop the server.
2. Put the older binary or image back.
3. Restore the backup you took before the upgrade with `orbit restore <file>` ([backup.md](backup.md#restore)). The
   restore moves the current files aside; it does not delete them.
4. Start the server.

Changes made after that backup are lost, so take it immediately before the upgrade. That includes revocations: an API
token revoked after the backup works again, so revoke it again, and so does a session that was signed out or ended and has
not expired.

Restoring the backup also restores the connected apps as they were at that moment:

- An app that has renewed its access since the upgrade has to be connected again. With the default one-hour access
  tokens that is nearly every app used since then.
- **Connections you ended after the upgrade are live again. End them again.**
- **Client secrets changed after the upgrade go back to the old ones.** If you changed a secret because it leaked, change
  it again at once.
- Apps connected and clients created after the upgrade are gone.

## After the upgrade

- The web app does not replace itself in the middle of your work. When the new version has been downloaded, it
  offers to reload ([pwa-ios.md](pwa-ios.md#updates)).
- If the release notes name new configuration keys, `orbit config check` validates your configuration against the
  new version, and `orbit config env` lists every variable with its default.
