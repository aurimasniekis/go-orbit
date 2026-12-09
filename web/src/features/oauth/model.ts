import type { OAuthClient, OAuthGrant } from '@/lib/api/types'

/** OAuthStatus is what the server's public discovery document says about OAuth. */
export interface OAuthStatus {
  enabled: boolean
  /** Permissions an app may be granted (mcp.oauth.scopes). */
  scopes: string[]
  /** Apps identified by a client ID metadata document (ChatGPT) are accepted. */
  metadataDocuments: boolean
  /** Apps may register themselves (dynamic client registration). */
  registration: boolean
}

export const OAUTH_OFF: OAuthStatus = { enabled: false, scopes: [], metadataDocuments: false, registration: false }

/** parseStatus reads the RFC 8414 authorization server metadata. */
export function parseStatus(doc: unknown): OAuthStatus {
  if (!doc || typeof doc !== 'object') return OAUTH_OFF
  const d = doc as Record<string, unknown>
  return {
    enabled: typeof d.issuer === 'string',
    scopes: Array.isArray(d.scopes_supported) ? d.scopes_supported.filter((s): s is string => typeof s === 'string') : [],
    metadataDocuments: d.client_id_metadata_document_supported === true,
    registration: typeof d.registration_endpoint === 'string',
  }
}

/** redirectLines turns a textarea (one URI per line) into a list: trimmed, no blanks, no repeats. */
export function redirectLines(text: string): string[] {
  const out: string[] = []
  for (const line of text.split(/\r?\n/)) {
    const u = line.trim()
    if (u && !out.includes(u)) out.push(u)
  }
  return out
}

export type ClientKind = OAuthClient['kind']

/** kindLabel is how a client's registration is described to people. */
export function kindLabel(kind: ClientKind): string {
  switch (kind) {
    case 'static':
      return 'Added by an administrator'
    case 'cimd':
      return 'Identified by its metadata document'
    default:
      return 'Registered itself'
  }
}

/** hostOf returns the host of a URL, or '' when it is not one. */
export function hostOf(raw: string | undefined): string {
  if (!raw) return ''
  try {
    return new URL(raw).host
  } catch {
    return ''
  }
}

/**
 * unusedClients are the apps that registered themselves (or were found by a
 * metadata document) and that nobody has connected: what "Delete unused"
 * removes. Static clients are never included, nor are clients with an open
 * consent request: server eviction spares them too.
 */
export function unusedClients(clients: OAuthClient[], grants: Pick<OAuthGrant, 'client_ref'>[]): OAuthClient[] {
  const used = new Set(grants.map((g) => g.client_ref))
  return clients.filter((c) => c.kind !== 'static' && !c.has_pending_request && !used.has(c.id))
}

/** secretLabel describes how a client authenticates, without revealing anything secret. */
export function authLabel(c: Pick<OAuthClient, 'token_endpoint_auth_method' | 'secret_last4'>): string {
  if (c.token_endpoint_auth_method === 'none') return 'Public client (PKCE)'
  return `Secret ••••${c.secret_last4 ?? ''}`
}
