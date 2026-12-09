import { queryOptions } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema.gen'
import type { Page } from '@/lib/api/types'

type S = components['schemas']
export type Rule = S['Rule']
export type RuleInput = S['RuleInput']
export type RuleTarget = S['Target']
export type RuleAction = Rule['action']
export type TargetBy = RuleTarget['by']
export type DryRunInput = S['DryRunInput']
export type DryRunEvent = S['DryRunEvent']
export type DryRunResult = S['DryRunResult']
export type FieldOutcome = S['FieldOutcome']
export type ItemPreview = S['ItemPreview']
export type ExprIssue = S['ExprIssue']
export type ExprError = S['ExprError']
export type LogEntry = S['LogEntry']
export type LogEntryDetail = S['LogEntryDetail']
export type Outcome = LogEntry['outcome']
export type PulseStatus = S['PulseIntegration']
export type ConsumerStatus = S['ConsumerStatus']

/**
 * Query keys. `lib/watch-sync.ts` invalidates `['pulse', 'rules']` and
 * `['pulse', 'status']` on a `pulse_rule` change and `['pulse', 'events',
 * 'head']` on a `pulse_event` change, so keep those prefixes.
 */
export const pulseKeys = {
  all: ['pulse'] as const,
  status: ['pulse', 'status'] as const,
  rules: ['pulse', 'rules'] as const,
  ruleList: ['pulse', 'rules', 'list'] as const,
  rule: (id: string) => ['pulse', 'rules', 'one', id] as const,
  heads: ['pulse', 'events', 'head'] as const,
  head: (ruleId: string, outcome: string) => ['pulse', 'events', 'head', ruleId, outcome] as const,
  recent: ['pulse', 'events', 'recent'] as const,
  event: (id: string) => ['pulse', 'events', 'one', id] as const,
}

export const statusQuery = queryOptions({
  queryKey: pulseKeys.status,
  queryFn: ({ signal }) => api<PulseStatus>('/pulse/status', { signal }),
  // The connection changes without a change-feed event; look again now and then.
  refetchInterval: 20_000,
  retry: false,
})

export const rulesQuery = queryOptions({
  queryKey: pulseKeys.ruleList,
  queryFn: ({ signal }) => api<{ items: Rule[] }>('/pulse/rules', { signal }).then((r) => r.items),
  retry: false,
})

export const ruleQuery = (id: string) =>
  queryOptions({
    queryKey: pulseKeys.rule(id),
    queryFn: ({ signal }) => api<Rule>(`/pulse/rules/${encodeURIComponent(id)}`, { signal }),
    retry: false,
  })

export interface EventFilter {
  ruleId: string
  outcome: Outcome | ''
}

export const HEAD_SIZE = 50

/** listEvents reads one page of the event log, newest first. */
export function listEvents(f: EventFilter, opts: { cursor?: string; limit?: number; signal?: AbortSignal } = {}) {
  return api<Page<LogEntry>>('/pulse/events', { signal: opts.signal, query: { rule_id: f.ruleId, outcome: f.outcome, limit: opts.limit ?? HEAD_SIZE, cursor: opts.cursor } })
}

/** headQuery is the newest page for a filter; the change feed invalidates it when a new log row arrives. */
export const headQuery = (f: EventFilter) =>
  queryOptions({
    queryKey: pulseKeys.head(f.ruleId, f.outcome),
    queryFn: ({ signal }) => listEvents(f, { signal }),
    retry: false,
  })

/** recentEventsQuery feeds the dry-run event picker. */
export const recentEventsQuery = queryOptions({
  queryKey: pulseKeys.recent,
  queryFn: ({ signal }) => listEvents({ ruleId: '', outcome: '' }, { signal, limit: 20 }).then((p) => p.items),
  staleTime: 15_000,
  retry: false,
})

export const eventQuery = (id: string) =>
  queryOptions({
    queryKey: pulseKeys.event(id),
    queryFn: ({ signal }) => api<LogEntryDetail>(`/pulse/events/${encodeURIComponent(id)}`, { signal }),
    staleTime: Infinity, // log rows never change
    retry: false,
  })

export const ruleETag = (r: Pick<Rule, 'revision'>) => `"r${r.revision}"`
const rid = (id: string) => encodeURIComponent(id)

export const createRule = (input: RuleInput) => api<Rule>('/pulse/rules', { method: 'POST', body: input })
export const updateRule = (r: Pick<Rule, 'id' | 'revision'>, input: RuleInput) => api<Rule>(`/pulse/rules/${rid(r.id)}`, { method: 'PUT', body: input, ifMatch: ruleETag(r) })
export const deleteRule = (r: Pick<Rule, 'id' | 'revision'>) => api<void>(`/pulse/rules/${rid(r.id)}`, { method: 'DELETE', ifMatch: ruleETag(r) })
export const dryRun = (input: DryRunInput, signal?: AbortSignal) => api<DryRunResult>('/pulse/rules/dry-run', { method: 'POST', body: input, signal })

/** inputOf turns a stored rule back into the full-replacement body PUT expects. */
export function inputOf(r: Rule, patch: Partial<RuleInput> = {}): RuleInput {
  const out: RuleInput = { name: r.name, description: r.description, enabled: r.enabled, subject: r.subject, when: r.when, action: r.action, fields: { ...r.fields } }
  if (r.action === 'update_item') {
    if (r.target) out.target = { ...r.target }
    out.fallback_create = r.fallback_create
  }
  return { ...out, ...patch }
}
