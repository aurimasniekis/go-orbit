import { queryOptions } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import { qk } from '@/lib/api/queries'
import type { OAuthClient, OAuthClientCreated, OAuthGrant } from '@/lib/api/types'
import { OAUTH_OFF, parseStatus, type OAuthStatus } from './model'

/**
 * oauthStatusQuery asks the public discovery document whether OAuth is on and
 * what it accepts. It answers 404 when OAuth is off, which is not an error here.
 */
export const oauthStatusQuery = queryOptions({
  queryKey: qk.oauthStatus,
  queryFn: async ({ signal }): Promise<OAuthStatus> => {
    const res = await fetch('/.well-known/oauth-authorization-server', { signal, headers: { Accept: 'application/json' } })
    if (!res.ok) return OAUTH_OFF
    return parseStatus(await res.json())
  },
  staleTime: 60_000,
  retry: false,
})

/** The signed-in user's own connected apps. */
export const grantsQuery = queryOptions({
  queryKey: qk.oauthGrants,
  queryFn: ({ signal }) => api<{ items: OAuthGrant[] }>('/oauth/grants', { signal }).then((r) => r.items),
})

/** Every user's connected apps (needs users.manage). */
export const allGrantsQuery = queryOptions({
  queryKey: [...qk.oauthGrants, 'all'],
  queryFn: ({ signal }) => api<{ items: OAuthGrant[] }>('/oauth/grants', { signal, query: { all: true } }).then((r) => r.items),
})

/** Every OAuth client (needs users.manage). */
export const clientsQuery = queryOptions({
  queryKey: qk.oauthClients,
  queryFn: ({ signal }) => api<{ items: OAuthClient[] }>('/oauth/clients', { signal }).then((r) => r.items),
})

export const revokeGrant = (id: string) => api(`/oauth/grants/${encodeURIComponent(id)}`, { method: 'DELETE' })
export const deleteClient = (id: string) => api(`/oauth/clients/${encodeURIComponent(id)}`, { method: 'DELETE' })

export interface NewClient {
  client_name: string
  client_uri?: string
  redirect_uris: string[]
  scopes: string[]
  token_endpoint_auth_method: 'none' | 'client_secret_basic' | 'client_secret_post'
}

export const createClient = (body: NewClient) => api<OAuthClientCreated>('/oauth/clients', { method: 'POST', body })
export const rotateSecret = (id: string) => api<OAuthClientCreated>(`/oauth/clients/${encodeURIComponent(id)}/rotate-secret`, { method: 'POST' })
