import { queryOptions, infiniteQueryOptions } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import type { AuditEntry, Page, TokenCreated } from '@/lib/api/types'
import { parseTools, type OpenAPIDoc } from './tools'

export const mcpKeys = {
  tools: ['mcp', 'tools'] as const,
  activity: ['mcp', 'activity'] as const,
}

/** The tool list, derived from the server's own OpenAPI document. */
export const toolsQuery = queryOptions({
  queryKey: mcpKeys.tools,
  queryFn: ({ signal }) => api<OpenAPIDoc>('/openapi.json', { signal }).then(parseTools),
  staleTime: 10 * 60_000,
})

const PAGE = 25

/** Audit entries written through the MCP channel, newest first (the server filters with via=mcp). */
export const activityQuery = infiniteQueryOptions({
  queryKey: mcpKeys.activity,
  queryFn: ({ signal, pageParam }) => api<Page<AuditEntry>>('/audit', { signal, query: { via: 'mcp', limit: PAGE, cursor: pageParam || undefined } }),
  initialPageParam: '',
  getNextPageParam: (last) => last.next_cursor || undefined,
  retry: false,
})

/** createAssistantToken uses the regular token creation operation (it asks for re-authentication when needed). */
export function createAssistantToken(name: string, grants: string[]) {
  return api<TokenCreated>('/tokens', { method: 'POST', body: { name: name.trim(), grants } })
}
