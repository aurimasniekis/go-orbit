import * as React from 'react'
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { ArrowDownUp, ChevronRight, FolderPlus, Folders, Plus, SearchX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { PageContainer, PageHeader } from '@/components/shell/PageHeader'
import { useInspectorParam } from '@/features/items/inspector-route'
import { ItemInspector, useInspectorMode } from '@/features/items/inspector/Inspector'
import { useItemActions, usePendingDeletes } from '@/features/items/mutations'
import { flattenPages, itemListQuery, useLabelKeys } from '@/features/items/queries'
import { viewFoldersQuery } from '@/lib/api/queries'
import { resolveStyledIcon } from '@/lib/styled-icon'
import { cn } from '@/lib/utils'
import { card, FolderCard, ViewCard } from './cards'
import { chipFields, groupItems } from './grouping'
import { useNow } from './hooks'
import { ListLayout } from './layouts/list/ListLayout'
import { readOptions } from './options'
import { NodeMenu } from './NodeMenu'
import { openNewFolder } from './folder-dialogs'
import { openNewView } from './new-view'
import { useUserNames } from './share-people'
import { ancestorsOf, MAX_DEPTH } from './tree'
import { useViewTree } from './useViewTree'

export type FolderTab = 'all' | 'views'

/** validateFolderSearch keeps ?tab=views; All items is the default and has no param. */
export function validateFolderSearch(search: Record<string, unknown>): { tab?: 'views' } {
  return search.tab === 'views' ? { tab: 'views' } : {}
}

const SORTS = [
  { value: 'created_at:desc', label: 'Newest first' },
  { value: 'created_at:asc', label: 'Oldest first' },
  { value: 'updated_at:desc', label: 'Recently changed' },
  { value: 'due_at:asc', label: 'Due soonest' },
  { value: 'title:asc', label: 'Title A to Z' },
]

/**
 * FolderPage (/folders/$id): opens on "All items", every item matching any
 * view in the folder or below, each once; the "Views" tab lists what is in
 * the folder (subfolders and views as cards). A folder shared with you is
 * read-only.
 */
export function FolderPage({ id }: { id: string }) {
  const tree = useViewTree()
  const folders = useQuery(viewFoldersQuery)
  const { names, byUser } = useUserNames()
  const node = tree.folders.get(id)
  const tab: FolderTab = useSearch({ strict: false, select: (s) => ((s as { tab?: string }).tab === 'views' ? 'views' : 'all') })
  const navigate = useNavigate()
  const [rechecked, setRechecked] = React.useState(false)

  // A folder missing from the list may only mean the list is old: check once with the server.
  const missing = !node && tree.ready
  React.useEffect(() => {
    if (missing && !rechecked) {
      setRechecked(true)
      void folders.refetch()
    }
  }, [missing, rechecked, folders])

  if (!node) {
    if (!tree.ready || (missing && (!rechecked || folders.isFetching))) return <FolderSkeleton />
    return (
      <PageContainer>
        <PageHeader title="Folder not found" back={{ to: '/views', label: 'Views' }} />
        <EmptyState
          icon={SearchX}
          title="This folder does not exist, was deleted, or is no longer shared with you."
          action={
            <Button asChild>
              <Link to="/views">Go to Views</Link>
            </Button>
          }
        />
      </PageContainer>
    )
  }

  const trail = ancestorsOf(tree, node)
  const parent = trail[trail.length - 1]
  const subfolders = node.children.filter((c) => c.kind === 'folder')
  const views = node.children.filter((c) => c.kind === 'view')
  const f = node.folder
  const owner = node.shareRoot ? (byUser.get(f.owner_id) ? `Shared by ${byUser.get(f.owner_id)}` : 'Shared with you') : undefined
  const shared = node.mine && node.recipients.length > 0 ? `Shared with ${names(node.recipients)}` : undefined
  const sub = [owner ?? (!node.mine ? 'Shared with you, read-only' : undefined), shared].filter(Boolean).join(' · ')

  return (
    <FolderBody key={id}>
      <PageContainer>
        <PageHeader
          title={f.name}
          icon={resolveStyledIcon(f.icon || 'folder', f.icon_style)}
          back={{ to: parent ? `/folders/${parent.id}` : '/views', label: parent?.folder.name ?? 'Views' }}
          eyebrow={sub || undefined}
          description={f.description || undefined}
          actions={
            <>
              {node.mine && (
                <Button variant="secondary" onClick={() => openNewView(node.id)} className="max-md:hidden">
                  <Plus aria-hidden="true" strokeWidth={1.75} /> New view here
                </Button>
              )}
              <NodeMenu node={node} />
            </>
          }
        />
        <nav aria-label="Breadcrumb" className="-mt-2 mb-4 hidden text-meta text-muted md:block">
          <ol className="flex flex-wrap items-center gap-1">
            <li>
              <Link to="/views" className="rounded-sm hover:text-primary">
                Views
              </Link>
            </li>
            {trail.map((a) => (
              <li key={a.id} className="flex items-center gap-1">
                <ChevronRight className="size-3" strokeWidth={1.75} aria-hidden="true" />
                <Link to="/folders/$id" params={{ id: a.id }} className="rounded-sm hover:text-primary">
                  {a.folder.name}
                </Link>
              </li>
            ))}
            <li aria-current="page" className="flex items-center gap-1 text-secondary">
              <ChevronRight className="size-3" strokeWidth={1.75} aria-hidden="true" />
              {f.name}
            </li>
          </ol>
        </nav>
        <Tabs value={tab} onValueChange={(v) => void navigate({ to: '.', search: ((prev: Record<string, unknown>) => ({ ...prev, tab: v === 'views' ? 'views' : undefined, item: undefined })) as never, replace: true })}>
          <TabsList aria-label="Folder">
            <TabsTrigger value="all">All items</TabsTrigger>
            <TabsTrigger value="views">Views</TabsTrigger>
          </TabsList>
          <TabsContent value="all">{tab === 'all' && <AllItems folderId={id} empty={node.children.length === 0} mine={node.mine} newViewIn={node.id} />}</TabsContent>
          <TabsContent value="views">
            {node.children.length === 0 ? (
              <div className="rounded-lg border border-dashed border-default">
                <EmptyState
                  icon={Folders}
                  title="Nothing in this folder yet."
                  description={node.mine ? 'File views here with Move to…, or make a new one.' : 'The owner has not put anything here yet.'}
                  action={
                    node.mine ? (
                      <Button variant="secondary" onClick={() => openNewView(node.id)}>
                        <Plus aria-hidden="true" /> New view here
                      </Button>
                    ) : undefined
                  }
                />
              </div>
            ) : (
              <div className="flex flex-col gap-6">
                {subfolders.length > 0 && (
                  <section aria-labelledby="folder-subfolders">
                    <h2 id="folder-subfolders" className="mb-2 px-1 text-micro text-muted">
                      Folders
                    </h2>
                    <ul className="grid grid-cols-1 gap-2 min-[560px]:grid-cols-2">
                      {subfolders.map((n) => (
                        <FolderCard key={n.id} node={n as never} />
                      ))}
                    </ul>
                  </section>
                )}
                {views.length > 0 && (
                  <section aria-labelledby="folder-views">
                    <h2 id="folder-views" className="mb-2 px-1 text-micro text-muted">
                      Views
                    </h2>
                    <ul className="grid grid-cols-1 gap-2 min-[560px]:grid-cols-2">
                      {views.map((n) => (
                        <ViewCard key={n.id} node={n as never} />
                      ))}
                    </ul>
                  </section>
                )}
              </div>
            )}
            {node.mine && node.depth < MAX_DEPTH && node.children.length > 0 && (
              <button type="button" onClick={() => openNewFolder(node.id)} className={cn(card, 'mt-3 min-h-0 flex-row items-center gap-2 border-dashed py-2.5 text-[14px] text-secondary')}>
                <FolderPlus className="size-4" strokeWidth={1.75} aria-hidden="true" /> New folder here
              </button>
            )}
          </TabsContent>
        </Tabs>
      </PageContainer>
    </FolderBody>
  )
}

function FolderBody({ children }: { children: React.ReactNode }) {
  const inspector = useInspectorParam()
  const mode = useInspectorMode()
  return (
    <div className={cn('transition-[margin] duration-200 ease-orbit motion-reduce:transition-none', !!inspector.itemId && mode === 'push' && 'mr-[400px]')}>
      {children}
      {inspector.itemId && <ItemInspector key={inspector.itemId} itemId={inspector.itemId} onClose={inspector.close} />}
    </div>
  )
}

/**
 * AllItems (the folder page's first tab) lists the items that match any view in the folder and below (the
 * server ORs the views' filters, each read as yours, and lists an item once).
 * It is a plain list: newest first unless you pick another order.
 */
function AllItems({ folderId, empty, mine, newViewIn }: { folderId: string; empty: boolean; mine: boolean; newViewIn: string }) {
  const [sort, setSort] = React.useState(SORTS[0]!.value)
  // A folder with no views and no subfolders has nothing to combine: skip the request.
  const q = useInfiniteQuery({ ...itemListQuery({ folder: folderId, sort }), placeholderData: keepPreviousData, enabled: !empty })
  const labelKeys = useLabelKeys()
  const pendingDeletes = usePendingDeletes()
  const actions = useItemActions()
  const inspector = useInspectorParam()
  const now = useNow()
  const [selectedId, setSelectedId] = React.useState<string | undefined>(inspector.itemId)
  const items = React.useMemo(() => {
    const all = flattenPages(q.data?.pages)
    return pendingDeletes.size ? all.filter((i) => !pendingDeletes.has(i.id)) : all
  }, [q.data, pendingDeletes])
  const groups = React.useMemo(() => groupItems(items, '', labelKeys.byKey, now), [items, labelKeys.byKey, now])
  const options = React.useMemo(() => readOptions(undefined), [])
  const fields = React.useMemo(() => chipFields(undefined), [])

  const sortLabel = SORTS.find((s) => s.value === sort)?.label ?? 'Sort'
  let body: React.ReactNode
  if (empty)
    body = (
      <div className="rounded-lg border border-dashed border-default">
        <EmptyState
          icon={Folders}
          title="Nothing in this folder yet."
          description={mine ? 'File views here with Move to…, or make a new one. Their items will show up here.' : 'The owner has not put anything here yet.'}
          action={
            mine ? (
              <Button variant="secondary" onClick={() => openNewView(newViewIn)}>
                <Plus aria-hidden="true" /> New view here
              </Button>
            ) : undefined
          }
        />
      </div>
    )
  else if (q.isPending) body = <ListSkeleton />
  else if (q.isError && items.length === 0) {
    const tooLarge = (q.error as { code?: string }).code === 'folder_too_large'
    body = tooLarge ? (
      <EmptyState icon={SearchX} title="Too many views to combine." description="All items combines at most 50 views. Open a subfolder." />
    ) : (
      <ErrorState title="Could not load the items" error={q.error} onRetry={() => void q.refetch()} />
    )
  } else if (items.length === 0)
    body = (
      <div className="rounded-lg border border-dashed border-default">
        <EmptyState icon={SearchX} title="No items match the views in this folder." description="Items that match any view in the folder, or in a folder inside it, appear here." />
      </div>
    )
  else
    body = (
      <ListLayout
        view={undefined}
        layout="list"
        groups={groups}
        items={items}
        allItems={items}
        groupBy=""
        labelKeys={labelKeys.byKey}
        fields={fields}
        visibleFields={[]}
        options={options}
        setOptions={() => undefined}
        sort={sort}
        filter=""
        selectedId={selectedId}
        onSelect={setSelectedId}
        onOpen={inspector.open}
        onToggleDone={(item) => void actions.toggleDone(item)}
        actions={actions}
        collapsed={new Set()}
        onToggleGroup={() => undefined}
        hasMore={!!q.hasNextPage}
        fetchingMore={q.isFetchingNextPage}
        fetchMore={() => void q.fetchNextPage()}
        now={now}
      />
    )

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="min-w-0 text-meta text-muted">Items matching any view in this folder or below, each listed once.</p>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" aria-label={`Sort: ${sortLabel}`}>
              <ArrowDownUp aria-hidden="true" strokeWidth={1.75} /> {sortLabel}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuRadioGroup value={sort} onValueChange={setSort}>
              {SORTS.map((s) => (
                <DropdownMenuRadioItem key={s.value} value={s.value}>
                  {s.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className={cn('transition-opacity duration-150', q.isPlaceholderData && 'opacity-60')} aria-busy={q.isPlaceholderData || undefined}>
        {body}
      </div>
    </div>
  )
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-1.5" aria-busy="true" aria-label="Loading items">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="flex items-start gap-3 rounded-lg border border-subtle bg-surface px-3 py-3">
          <Skeleton className="size-5 rounded-full" />
          <div className="flex-1">
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="mt-2 h-3 w-3/4" />
          </div>
        </div>
      ))}
    </div>
  )
}

function FolderSkeleton() {
  return (
    <PageContainer aria-busy="true">
      <div className="pt-9 pb-6">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="mt-2 h-4 w-72" />
      </div>
      <ListSkeleton />
    </PageContainer>
  )
}

