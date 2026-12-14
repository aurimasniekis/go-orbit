import { Link } from '@tanstack/react-router'
import { FolderPlus, Plus } from 'lucide-react'
import { PageContainer, PageHeader } from '@/components/shell/PageHeader'
import { resolveStyledIcon } from '@/lib/styled-icon'
import { card, FolderCard, ViewCard } from './cards'
import { openNewFolder } from './folder-dialogs'
import { openNewView } from './new-view'
import { useViews } from './useViews'
import { useViewTree } from './useViewTree'

const newCard = 'flex min-h-[76px] w-full items-center gap-3 rounded-lg border border-dashed border-default px-3 text-left text-[15px] text-secondary transition-colors hover:border-strong hover:bg-surface-hover hover:text-primary'

/**
 * ViewsList is the phone "Views" tab: the same views as the sidebar, in the
 * same order (smart views, then yours by position), as cards: smart views in
 * a two-column grid, custom views with a drawing of their layout.
 */
export function ViewsList() {
  const views = useViews()
  const tree = useViewTree()
  const folders = tree.roots.filter((n) => n.kind === 'folder')
  const rootViews = tree.roots.filter((n) => n.kind === 'view')
  return (
    <PageContainer>
      <PageHeader title="Views" />
      <div className="flex flex-col gap-6">
        <section aria-labelledby="views-smart">
          <h2 id="views-smart" className="mb-2 px-1 text-micro text-muted">
            Smart views
          </h2>
          <ul className="grid grid-cols-2 gap-2">
            {views.smart.map((v) => {
              const Icon = resolveStyledIcon(v.icon, v.icon_style)
              return (
                <li key={v.slug}>
                  <Link to={v.path} className={card}>
                    <span className="flex items-center justify-between">
                      <span className="flex size-8 items-center justify-center rounded-md bg-elevated text-secondary group-data-[status=active]:text-accent-fg">
                        <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
                      </span>
                      {v.count !== undefined && v.count > 0 && <span className="font-mono text-meta text-muted tabular">{v.count}</span>}
                    </span>
                    <span className="text-[15px] leading-5 font-medium text-primary">{v.name}</span>
                  </Link>
                </li>
              )
            })}
          </ul>
        </section>
        {folders.length > 0 && (
          <section aria-labelledby="views-folders">
            <h2 id="views-folders" className="mb-2 px-1 text-micro text-muted">
              Folders
            </h2>
            <ul className="grid grid-cols-1 gap-2 min-[560px]:grid-cols-2">
              {folders.map((n) => (
                <FolderCard key={n.id} node={n} />
              ))}
            </ul>
          </section>
        )}
        <section aria-labelledby="views-custom">
          <h2 id="views-custom" className="mb-2 px-1 text-micro text-muted">
            Your views
          </h2>
          <ul className="grid grid-cols-1 gap-2 min-[560px]:grid-cols-2">
            {rootViews.map((n) => (
              <ViewCard key={n.id} node={n} />
            ))}
            <li>
              <button type="button" onClick={() => openNewView()} className={newCard}>
                <span className="flex size-8 items-center justify-center rounded-md bg-elevated">
                  <Plus className="size-4" strokeWidth={1.75} aria-hidden="true" />
                </span>
                New view
              </button>
            </li>
            <li>
              <button type="button" onClick={() => openNewFolder()} className={newCard}>
                <span className="flex size-8 items-center justify-center rounded-md bg-elevated">
                  <FolderPlus className="size-4" strokeWidth={1.75} aria-hidden="true" />
                </span>
                New folder
              </button>
            </li>
          </ul>
        </section>
      </div>
    </PageContainer>
  )
}
