import { queryOptions } from '@tanstack/react-query'
import { api, ApiError } from './client'
import type { AuthSession, Folder, OIDCLink, Page, PermissionInfo, Token, User, View } from './types'

/**
 * Query keys. Plain arrays with a stable first segment so a whole family can
 * be invalidated with its prefix (e.g. `qc.invalidateQueries({ queryKey: qk.views })`
 * refreshes the list and every single view). Feature code adds its own keys
 * here rather than inlining arrays.
 */
export const qk = {
  session: ['session'] as const,
  views: ['views'] as const,
  viewFolders: ['view-folders'] as const,
  viewFolder: (id: string) => ['view-folders', 'one', id] as const,
  view: (idOrSlug: string) => ['views', 'one', idOrSlug] as const,
  /** Every item query: lists and single items. */
  items: ['items'] as const,
  /** Every item list (any parameters). */
  itemLists: ['items', 'list'] as const,
  itemList: (params: Record<string, string | number | undefined>) => ['items', 'list', params] as const,
  item: (id: string) => ['items', 'one', id] as const,
  labelKeys: ['label-keys'] as const,
  labelValues: (key: string) => ['label-keys', 'values', key] as const,
  tags: (prefix: string) => ['tags', prefix] as const,
  mentions: (prefix: string) => ['mentions', prefix] as const,
  authSessions: ['auth', 'sessions'] as const,
  oidcLinks: ['auth', 'oidc-links'] as const,
  permissions: ['auth', 'permissions'] as const,
  tokens: ['tokens'] as const,
  oauthStatus: ['oauth', 'status'] as const,
  oauthGrants: ['oauth', 'grants'] as const,
  oauthClients: ['oauth', 'clients'] as const,
  users: ['users'] as const,
}

/**
 * viewsQuery lists smart and custom views with their item counts. It resolves
 * to null while the backend does not serve /views yet (404/405/501), so the
 * shell can fall back to the built-in smart views without counts.
 */
export const viewsQuery = queryOptions({
  queryKey: qk.views,
  queryFn: async ({ signal }): Promise<View[] | null> => {
    try {
      const page = await api<Page<View>>('/views', { signal })
      return [...page.items].sort((a, b) => a.position - b.position)
    } catch (e) {
      if (e instanceof ApiError && [404, 405, 501].includes(e.status)) return null
      throw e
    }
  },
  staleTime: 30_000,
  retry: false,
})

/**
 * viewFoldersQuery lists the view folders you can see (yours and the ones
 * shared with you), flat. A server without folders (404/405/501) gives an
 * empty list, so the sidebar shows views at the top level as before.
 */
export const viewFoldersQuery = queryOptions({
  queryKey: qk.viewFolders,
  queryFn: async ({ signal }): Promise<Folder[]> => {
    try {
      const page = await api<Page<Folder>>('/view-folders', { signal })
      return page.items
    } catch (e) {
      if (e instanceof ApiError && [404, 405, 501].includes(e.status)) return []
      throw e
    }
  },
  staleTime: 30_000,
  retry: false,
})

export const authSessionsQuery = queryOptions({
  queryKey: qk.authSessions,
  queryFn: ({ signal }) => api<{ items: AuthSession[] }>('/auth/sessions', { signal }).then((r) => r.items),
})

export const oidcLinksQuery = queryOptions({
  queryKey: qk.oidcLinks,
  queryFn: ({ signal }) => api<{ items: OIDCLink[] }>('/auth/oidc/links', { signal }).then((r) => r.items),
})

export const permissionsQuery = queryOptions({
  queryKey: qk.permissions,
  queryFn: ({ signal }) => api<{ items: PermissionInfo[] }>('/auth/permissions', { signal }).then((r) => r.items),
  staleTime: 5 * 60_000,
})

export const tokensQuery = queryOptions({
  queryKey: qk.tokens,
  queryFn: ({ signal }) => api<{ items: Token[] }>('/tokens', { signal }).then((r) => r.items),
})

export const usersQuery = queryOptions({
  queryKey: qk.users,
  queryFn: ({ signal }) => api<{ items: User[] }>('/users', { signal }).then((r) => r.items),
})
