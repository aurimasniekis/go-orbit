import * as React from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Trash2, Undo2 } from 'lucide-react'
import { PageContainer, PageHeader } from '@/components/shell/PageHeader'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback'
import { useInspectorParam } from '@/features/items/inspector-route'
import { ItemInspector, useInspectorMode } from '@/features/items/inspector/Inspector'
import { peopleQuery } from '@/features/people/api'
import type { Item } from '@/lib/api/types'
import { useSession } from '@/lib/session'
import { cn } from '@/lib/utils'
import { trashQuery } from './api'
import { trashTiming } from './timing'
import { useTrashActions } from './useTrashActions'

/**
 * TrashPage lists the items you deleted (and your household's that you
 * deleted), newest first: when each was deleted and when it goes for good,
 * with Restore, Delete forever (owner only) and Empty trash. Opening a row
 * shows the item read-only with a Restore banner.
 */
export function TrashPage() {
  const { data: session } = useSession()
  const me = session?.user?.id
  const q = useInfiniteQuery(trashQuery)
  const people = useQuery({ ...peopleQuery, enabled: !!me })
  const actions = useTrashActions()
  const inspector = useInspectorParam()
  const pushed = useInspectorMode() === 'push' && !!inspector.itemId
  const [now] = React.useState(() => new Date())
  const [confirm, setConfirm] = React.useState<'empty' | Item | null>(null)

  const items = React.useMemo(() => q.data?.pages.flatMap((p) => p.items) ?? [], [q.data])
  const ownerName = React.useMemo(() => {
    const m = new Map<string, string>()
    for (const p of people.data ?? []) if (p.user_id) m.set(p.user_id, p.display_name || p.handle)
    return m
  }, [people.data])
  // The server's counts: they cover every page, loaded or not.
  const owned = q.data?.pages[0]?.owned ?? 0
  const [restoring, setRestoring] = React.useState<ReadonlySet<string>>(new Set())
  const inFlight = React.useRef(new Set<string>())
  const restore = async (item: Item) => {
    if (inFlight.current.has(item.id)) return
    inFlight.current.add(item.id)
    setRestoring(new Set(inFlight.current))
    try {
      await actions.restore(item)
    } finally {
      inFlight.current.delete(item.id)
      setRestoring(new Set(inFlight.current))
    }
  }

  return (
    <div className={cn('transition-[margin] duration-200 ease-orbit', pushed && 'mr-[400px]')}>
      <PageContainer>
        <PageHeader
          title="Trash"
          icon={Trash2}
          back={{ to: '/more', label: 'More' }}
          description="Deleted items are kept here for a while, then deleted for good. Restore one to put it back exactly as it was."
          actions={
            owned > 0 ? (
              <Button variant="danger" onClick={() => setConfirm('empty')}>
                <Trash2 aria-hidden="true" /> Empty trash
              </Button>
            ) : undefined
          }
        />
        <div className="pb-10">
          {q.isPending ? (
            <div className="flex flex-col gap-2" aria-busy="true">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-16 w-full rounded-lg" />
              ))}
            </div>
          ) : q.isError ? (
            <ErrorState title="Could not load the trash" error={q.error} onRetry={() => void q.refetch()} />
          ) : items.length === 0 ? (
            <EmptyState icon={Trash2} title="The trash is empty." description="Items you delete show up here before they are gone for good." />
          ) : (
            <>
              <ul aria-label="Deleted items" className="divide-y divide-subtle overflow-hidden rounded-lg border border-subtle bg-surface">
                {items.map((item) => (
                  <TrashRow
                    key={item.id}
                    item={item}
                    now={now}
                    mine={item.owner_id === me}
                    owner={ownerName.get(item.owner_id)}
                    onOpen={() => inspector.open(item.id)}
                    restoring={restoring.has(item.id)}
                    onRestore={() => void restore(item)}
                    onDeleteForever={() => setConfirm(item)}
                  />
                ))}
              </ul>
              {q.hasNextPage && (
                <div className="mt-4 flex justify-center">
                  <Button onClick={() => void q.fetchNextPage()} disabled={q.isFetchingNextPage}>
                    {q.isFetchingNextPage ? 'Loading…' : 'Show more'}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      </PageContainer>
      {inspector.itemId && <ItemInspector key={inspector.itemId} itemId={inspector.itemId} onClose={inspector.close} />}

      <ConfirmDialog
        open={confirm === 'empty'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Empty the trash?"
        description={`${owned === 1 ? '1 item' : `${owned} items`} you own and their attachments will be deleted for good. This cannot be undone.`}
        confirmLabel="Empty trash"
        tone="danger"
        onConfirm={() => actions.empty()}
      />
      <ConfirmDialog
        open={!!confirm && confirm !== 'empty'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title="Delete forever?"
        description={confirm && confirm !== 'empty' ? `“${confirm.title}” and its attachments will be deleted for good. This cannot be undone.` : undefined}
        confirmLabel="Delete forever"
        tone="danger"
        onConfirm={() => (confirm && confirm !== 'empty' ? actions.deleteForever(confirm) : undefined)}
      />
    </div>
  )
}

interface TrashRowProps {
  item: Item
  now: Date
  /** The signed-in user owns the item (only the owner deletes it for good). */
  mine: boolean
  owner?: string
  /** A restore is in flight: the button is disabled so a double click sends one request. */
  restoring: boolean
  onOpen: () => void
  onRestore: () => void
  onDeleteForever: () => void
}

function TrashRow({ item, now, mine, owner, restoring, onOpen, onRestore, onDeleteForever }: TrashRowProps) {
  return (
    <li data-item-id={item.id} className="flex flex-col gap-3 px-3 py-3 sm:flex-row sm:items-center sm:gap-4">
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
        <span className="block truncate text-[15px] leading-5 text-primary md:text-[14px]">{item.title}</span>
        <span className="mt-0.5 block text-meta font-normal text-muted">
          {trashTiming(item, now)}
          {!mine && ` · owned by ${owner ?? 'someone in your household'}`}
        </span>
      </button>
      <div className="flex shrink-0 flex-wrap gap-2">
        <Button size="md" onClick={onRestore} disabled={restoring} aria-busy={restoring} aria-label={`Restore ${item.title}`}>
          <Undo2 aria-hidden="true" /> Restore
        </Button>
        {mine && (
          <Button size="md" variant="ghost" className="text-urgent-fg hover:text-urgent-fg" onClick={onDeleteForever} aria-label={`Delete forever ${item.title}`}>
            <Trash2 aria-hidden="true" /> Delete forever
          </Button>
        )}
      </div>
    </li>
  )
}
