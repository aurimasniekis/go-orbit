# OAuth contract

How Orbit lets MCP apps (ChatGPT and others) connect with OAuth 2.1. Everything here exists only when
`mcp.oauth.enabled` is true; with it off the OAuth endpoints and consent operations answer `404`. The guide is
[mcp.md](../guides/mcp.md); the security model is in [security.md](../guides/security.md#oauth-for-mcp-apps); the
decisions are in [DECISIONS.md](../DECISIONS.md).

## Roles

Orbit is both the **authorization server** and the **protected resource**. The resource is
`<http.public_url>/api/v1/mcp`; the issuer is `http.public_url` without a trailing slash. Both come from the
configuration, never from the request's `Host`.

## Endpoints

| Path | Purpose |
|---|---|
| `GET /.well-known/oauth-protected-resource/api/v1/mcp` | RFC 9728 metadata: `resource`, `authorization_servers`, `scopes_supported`, `bearer_methods_supported: ["header"]`. |
| `GET /.well-known/oauth-authorization-server` (also `/.well-known/openid-configuration`) | RFC 8414 metadata. Lists `authorization_code` and `refresh_token`, `code_challenge_methods_supported: ["S256"]`, the auth methods `none`, `client_secret_basic`, `client_secret_post`, `authorization_response_iss_parameter_supported: true`, `registration_endpoint` when dynamic registration is on and `client_id_metadata_document_supported` when metadata documents are on. |
| `GET /oauth/authorize` | Starts a connection. Validates the request, stores it and sends the browser to `/connect?request=<id>`. |
| `POST /oauth/token` | `authorization_code` and `refresh_token` grants. |
| `POST /oauth/revoke` | RFC 7009 revocation of an access or refresh token. |
| `POST /oauth/register` | RFC 7591 dynamic registration, public clients only. |
| `GET /connect` | The consent page of the web UI. |

Unauthenticated endpoints are rate limited per client address, and the token and revocation endpoints also per
client. A failed client authentication is counted per client and address on its own. This includes a secret sent for an
unknown client or for one that has none: it is answered with `401 invalid_client`, and with `429` once the limit is
reached.

### Authorization request

`response_type=code`, `client_id`, `redirect_uri`, `code_challenge` and `code_challenge_method=S256` are required.
`scope` lists permissions (space separated), `state` is returned unchanged and `resource`, when sent, must equal the
MCP resource (RFC 8707). Every response carries `iss`. Errors before the redirect address is trusted are shown to the
user; later ones go back to the app as `error` and `error_description` on the redirect.

The whole instance holds at most 10,000 open authorization requests (waiting for consent; each lives 10 minutes).
While it is full, a new request goes back to the app with `error=temporarily_unavailable`.

The code verifier is 43 to 128 characters from `A-Z a-z 0-9 - . _ ~`.

### Token response

`access_token` (`orb_at_…`), `token_type: Bearer`, `expires_in`, `refresh_token` (`orb_rt_…`) and `scope`. `scope` is
the connection's permissions narrowed by `mcp.oauth.scopes`, the client's own scopes and the user's current role. A
refresh may ask for a subset of that; asking for a permission that was removed is `invalid_scope`, and an empty
`scope` means "unchanged". A used code that is sent again by the same client with the right verifier and redirect URI, or
a reused refresh token, revokes the connection. Errors are the OAuth ones
(`invalid_request`, `invalid_client`, `invalid_grant`, `invalid_scope`, `unsupported_grant_type`) as JSON.

## Clients

| Kind | `client_id` | Verified | Authentication |
|---|---|---|---|
| Static | `ocl_…` (stable) | yes | `none`, or a secret (`orb_cs_…`) with `client_secret_basic` or `client_secret_post` |
| Dynamic | `ocl_…` | no | `none` |
| Metadata document | an https URL | no | `none` |

A metadata document client is fetched when a connection starts, through the outbound policy (public addresses
only, https, no redirects, 5 s, 16 KiB). The URL has at most 1024 characters, a path, no fragment, no credentials and
no dot segments (also not percent-encoded). The document must name itself as `client_id`, list `redirect_uris` and allow
the public-client method `none`. It is cached as its headers say, clamped to 5 minutes to 24 hours.

Redirect URIs must be https, or http on a loopback host (`localhost`, `127.0.0.1` or `[::1]`; any port matches), in
ASCII without spaces or backslashes, without a fragment or user information, and inside `mcp.oauth.redirect_hosts` when
that is set.

At most 500 clients that nobody has connected are kept (5 per host for metadata documents). At the cap the oldest
one older than 15 minutes is evicted (audit `oauth.client.evict`); when there is none, the new client is refused.

A dynamic or metadata document client without a connection is deleted `mcp.oauth.unused_client_ttl` after its last use.
One that a user has approved is kept for 30 days after its last use (or the TTL, if longer), with the remembered
consent. Static clients are kept.

## Consent and connections

- `GET /api/v1/oauth/requests/{id}` returns what the consent page shows: the client (name, kind, `verified`,
  `client_id_host` for metadata documents), the redirect address and host, the offered permissions with
  `preselected` flags and the permissions that can never be granted. Pre-selected = what the user granted this
  client before, plus requested permissions the user never declined; `items.read` is always on.
- `POST …/approve` (recent sign-in required) takes the chosen `scopes`, stores the connection and what the user left
  unticked, and answers with `redirect_to`. `POST …/deny` answers with an `access_denied` redirect. Both clear the
  browser binding cookie of the request.
- `GET /api/v1/oauth/grants` lists the user's connected apps with their narrowed permissions and last use;
  `DELETE /api/v1/oauth/grants/{id}` disconnects one. An ended or expired connection is deleted after a day; the audit
  log keeps the record.
- These are browser-session operations (permission `tokens.manage` for the grants), not MCP tools.

## Static client administration

Permission `users.manage`; browser session or CLI, never MCP. Create, update, rotate and delete need a recent
sign-in.

| Operation | Path |
|---|---|
| List (all kinds) | `GET /api/v1/oauth/clients` |
| Create | `POST /api/v1/oauth/clients` (`client_name`, `redirect_uris`, `scopes`, `auth_method`, optional `client_uri`); returns the secret once for a confidential client |
| Get | `GET /api/v1/oauth/clients/{id}` |
| Update | `PATCH /api/v1/oauth/clients/{id}` (static clients only; changing redirect URIs or scopes drops pending requests) |
| Rotate secret | `POST /api/v1/oauth/clients/{id}/rotate-secret` |
| Delete | `DELETE /api/v1/oauth/clients/{id}` (any kind; removes its connections and tokens) |

Omitted `scopes` on create store a snapshot of `mcp.oauth.scopes` at that moment.

## Using a token

Send `Authorization: Bearer orb_at_…` to `/api/v1/mcp`. A missing or refused token answers `401` with
`WWW-Authenticate: Bearer realm="orbit", resource_metadata="<protected resource metadata URL>"`, plus
`error="invalid_token"` only when a Bearer token was sent. On any other route the token is not a credential and the
answer carries no `WWW-Authenticate` header.
