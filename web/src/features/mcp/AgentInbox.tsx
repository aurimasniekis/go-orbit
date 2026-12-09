import * as React from 'react'
import { CheckCheck, Inbox, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState, ErrorState, Skeleton, Spinner } from '@/components/ui/feedback'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useItemActions, usePendingDeletes } from '@/features/items/mutations'
import { flattenPages, useItemList, useLabelKeys } from '@/features/items/queries'
import { SettingsSection } from '@/features/settings/SettingsPage'
import { ItemRow } from '@/features/views/layouts/list/ItemRow'
import type { Item } from '@/lib/api/types'
import { useIsMobile } from '@/lib/platform'

export type AgentTab = 'inbox' | 'processed' | 'all'

/** Filters of the agent inbox tabs: items an assistant captured over MCP, untriaged (Inbox) or triaged (Processed). */
export const AGENT_FILTERS: Record<AgentTab, string> = {
  inbox: 'source == "mcp" && triaged_at == nil && status != "done" && status != "archived"',
  processed: 'source == "mcp" && triaged_at != nil',
  all: 'source == "mcp"',
}

const FIELDS = { labels: true, tags: true, source: false, attachments: true } as const

/**
 * AgentInbox (mockup 03, "MCP & Agent inbox"): what assistants captured,
 * with Inbox / Processed / All tabs. Rows are the list's item rows: the
 * status toggle completes, Approve (or `e`'s "Move out of Inbox" in the menu)
 * triages, and the title opens the inspector on this page.
 */
export function AgentInbox({ onOpen }: { onOpen: (id: string) => void }) {
  const [tab, setTab] = React.useState<AgentTab>('inbox')
  // The count stays live on the Inbox tab whichever tab is shown.
  const inbox = useAgentList('inbox', true)
  const count = inbox.items.length
  return (
    <SettingsSection title="Agent inbox" description="Items your assistants captured over MCP. Approve them to move them out of the Inbox, or open one to edit it." bare>
      <Tabs value={tab} onValueChange={(v) => setTab(v as AgentTab)}>
        <TabsList aria-label="Agent inbox">
          <TabsTrigger value="inbox" className="pointer-coarse:h-11">
            Inbox
            {count > 0 && (
              <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-accent-soft px-1.5 font-mono text-micro text-accent-fg tabular" aria-label={`${count}${inbox.more ? ' or more' : ''} waiting`}>
                {count}
                {inbox.more ? '+' : ''}
              </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="processed" className="pointer-coarse:h-11">
            Processed
          </TabsTrigger>
          <TabsTrigger value="all" className="pointer-coarse:h-11">
            All
          </TabsTrigger>
        </TabsList>
        <TabsContent value="inbox">
          <AgentList tab="inbox" list={inbox} onOpen={onOpen} />
        </TabsContent>
        <TabsContent value="processed">
          <AgentListLoader tab="processed" onOpen={onOpen} />
        </TabsContent>
        <TabsContent value="all">
          <AgentListLoader tab="all" onOpen={onOpen} />
        </TabsContent>
      </Tabs>
    </SettingsSection>
  )
}

type AgentList = ReturnType<typeof useAgentList>

function useAgentList(tab: AgentTab, enabled: boolean) {
  const q = useItemList({ filter: AGENT_FILTERS[tab], sort: 'created_at:desc' }, enabled)
  const pendingDeletes = usePendingDeletes()
  const all = React.useMemo(() => flattenPages(q.data?.pages), [q.data])
  // Optimistic triage patches the cached item at once; drop it from the Inbox tab before the refetch.
  const items = React.useMemo(() => all.filter((i) => !pendingDeletes.has(i.id) && (tab !== 'inbox' || i.triaged_at === null)), [all, pendingDeletes, tab])
  return { q, items, more: !!q.hasNextPage }
}

function AgentListLoader({ tab, onOpen }: { tab: AgentTab; onOpen: (id: string) => void }) {
  const list = useAgentList(tab, true)
  return <AgentList tab={tab} list={list} onOpen={onOpen} />
}

const EMPTY: Record<AgentTab, { title: string; description: string }> = {
  inbox: { title: 'Nothing waiting.', description: 'What an assistant captures lands here until you approve it.' },
  processed: { title: 'Nothing approved yet.', description: 'Items you approve from the Inbox show up here.' },
  all: { title: 'No assistant captures yet.', description: 'Connect an assistant above, then ask it to capture something.' },
}

function AgentList({ tab, list, onOpen }: { tab: AgentTab; list: AgentList; onOpen: (id: string) => void }) {
  const actions = useItemActions()
  const labelKeys = useLabelKeys()
  const mobile = useIsMobile()
  const [now] = React.useState(() => new Date())
  const [selected, setSelected] = React.useState<string>()
  const { q, items } = list

  if (q.isPending) {
    return (
      <div className="flex flex-col gap-1.5" aria-busy="true">
        <Skeleton className="h-14 rounded-lg" />
        <Skeleton className="h-14 rounded-lg" />
      </div>
    )
  }
  if (q.isError && items.length === 0) {
    return (
      <div className="rounded-lg border border-subtle bg-surface">
        <ErrorState title="Could not load the agent inbox" error={q.error} onRetry={() => void q.refetch()} className="py-10" />
      </div>
    )
  }
  if (items.length === 0) {
    const e = EMPTY[tab]
    return (
      <div className="rounded-lg border border-subtle bg-surface">
        <EmptyState icon={tab === 'inbox' ? Inbox : Sparkles} title={e.title} description={e.description} className="py-10" />
      </div>
    )
  }
  return (
    <>
      <div role="list" aria-label={tab === 'inbox' ? 'Waiting for approval' : tab === 'processed' ? 'Approved items' : 'All assistant captures'} data-item-list="">
        {items.map((item: Item) => (
          <div key={item.id} role="listitem" className="pb-1.5">
            <ItemRow
              item={item}
              selected={item.id === selected}
              labelKeys={labelKeys.byKey}
              fields={FIELDS}
              groupBy=""
              actions={actions}
              onOpen={onOpen}
              onSelect={setSelected}
              onToggleDone={(i) => void actions.toggleDone(i)}
              mobile={mobile}
              now={now}
              trailing={
                item.triaged_at === null && (
                  <Button size="sm" variant="secondary" aria-label={`Approve ${item.title}`} onClick={() => void actions.triage(item)} className="-my-0.5 pointer-coarse:h-11 max-sm:px-2.5">
                    <CheckCheck strokeWidth={1.75} aria-hidden="true" />
                    <span className="max-sm:sr-only">Approve</span>
                  </Button>
                )
              }
            />
          </div>
        ))}
      </div>
      {q.hasNextPage && (
        <div className="flex justify-center pt-2">
          <Button variant="secondary" size="lg" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
            {q.isFetchingNextPage ? <Spinner label="Loading more" /> : null} Show more
          </Button>
        </div>
      )}
    </>
  )
}
