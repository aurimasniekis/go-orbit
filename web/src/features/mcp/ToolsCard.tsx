import { useQuery } from '@tanstack/react-query'
import { ChevronDown, Lock, Search, SearchX, Wrench } from 'lucide-react'
import * as React from 'react'
import { Collapsible } from 'radix-ui'
import { Badge } from '@/components/ui/badge'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback'
import { Input } from '@/components/ui/input'
import { SettingsSection } from '@/features/settings/SettingsPage'
import { cn } from '@/lib/utils'
import { toolsQuery } from './api'
import { filterTools, groupTools, KIND_INFO, type ToolKind } from './tools'

/** ToolsCard: a searchable reference of the tools an assistant can call, read from the server's OpenAPI document. */
export function ToolsCard() {
  const q = useQuery(toolsQuery)
  const [query, setQuery] = React.useState('')
  const [closed, setClosed] = React.useState<Partial<Record<ToolKind, boolean>>>({ read: true, write: true, destructive: true })
  const searching = query.trim() !== ''
  const shown = filterTools(q.data ?? [], query)
  const groups = groupTools(shown)
  return (
    <SettingsSection
      title="Tools"
      description={q.data ? `${q.data.length} tools, listed from this server. A token can only call tools its permissions allow.` : 'What an assistant can call.'}
      bare
    >
      <div className="rounded-lg border border-subtle bg-surface">
        <div className="border-b border-subtle p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" strokeWidth={1.75} aria-hidden="true" />
            <Input type="search" inputSize="lg" aria-label="Search tools" placeholder="Search tools" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-9 pointer-coarse:text-[16px]" disabled={!q.data} />
          </div>
        </div>
        {q.isPending && (
          <div className="flex flex-col gap-2 p-3" aria-busy="true">
            <Skeleton className="h-11" />
            <Skeleton className="h-11" />
            <Skeleton className="h-11" />
          </div>
        )}
        {q.isError && <ErrorState title="Could not load the tool list" error={q.error} onRetry={() => void q.refetch()} className="py-10" />}
        {q.data && q.data.length === 0 && <EmptyState icon={Wrench} title="No tools are exposed." description="MCP may be switched off on this server." className="py-10" />}
        {q.data && q.data.length > 0 && groups.length === 0 && <EmptyState icon={SearchX} title={`No tools match “${query.trim()}”.`} description="Try a name, a word from the description or a permission." className="py-10" />}
        <div aria-live="polite" className="sr-only">
          {searching && q.data ? `${shown.length} tools match` : ''}
        </div>
        {groups.map((g) => {
          const open = searching || !closed[g.kind]
          return (
            <Collapsible.Root key={g.kind} open={open} onOpenChange={(o) => !searching && setClosed((c) => ({ ...c, [g.kind]: !o }))} className="border-b border-subtle last:border-b-0">
              <Collapsible.Trigger className="flex min-h-11 w-full items-center gap-3 px-4 py-2 text-left transition-colors duration-150 ease-orbit hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent/25 focus-visible:ring-inset">
                <ChevronDown className={cn('size-4 shrink-0 text-muted transition-transform duration-150 ease-orbit', !open && '-rotate-90')} strokeWidth={1.75} aria-hidden="true" />
                <span className="text-item text-primary">{KIND_INFO[g.kind].label}</span>
                <Badge shape="count" tone={g.kind === 'destructive' ? 'urgent' : 'neutral'}>
                  {g.tools.length}
                </Badge>
                <span className="hidden min-w-0 truncate text-meta font-normal text-muted sm:inline">{KIND_INFO[g.kind].description}</span>
              </Collapsible.Trigger>
              <Collapsible.Content>
                <ul aria-label={`${KIND_INFO[g.kind].label} tools`} className="divide-y divide-subtle border-t border-subtle">
                  {g.tools.map((t) => (
                    <li key={t.name} className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-baseline sm:gap-4">
                      <code className="shrink-0 font-mono text-[13px] text-primary sm:w-72">{t.name}</code>
                      <span className="min-w-0 flex-1 text-[13px] leading-5 text-secondary">{t.summary}</span>
                      {t.permission && <code className="shrink-0 font-mono text-micro text-muted">{t.permission}</code>}
                    </li>
                  ))}
                </ul>
              </Collapsible.Content>
            </Collapsible.Root>
          )
        })}
      </div>
      <p className="mt-3 flex items-start gap-2 text-[13px] leading-5 text-muted">
        <Lock className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        <span>Telegram link codes, push subscriptions and bot signing secrets stay in the browser by design: assistants cannot create, read or rotate them.</span>
      </p>
    </SettingsSection>
  )
}
