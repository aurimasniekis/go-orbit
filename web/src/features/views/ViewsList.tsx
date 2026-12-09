import { Link } from '@tanstack/react-router'
import { Plus } from 'lucide-react'
import { PageContainer, PageHeader } from '@/components/shell/PageHeader'
import { resolveIcon } from '@/lib/icons'
import { Preview, layoutName } from './editor/LayoutPicker'
import { openNewView } from './new-view'
import { useViews } from './useViews'

const card =
  'group flex min-h-[76px] flex-col gap-2 rounded-lg border border-subtle bg-surface p-3 transition-colors duration-150 ease-orbit hover:border-default hover:bg-surface-hover active:bg-surface-hover data-[status=active]:border-accent/50'

/**
 * ViewsList is the phone "Views" tab: the same views as the sidebar, in the
 * same order (smart views, then yours by position), as cards: smart views in
 * a two-column grid, custom views with a drawing of their layout.
 */
export function ViewsList() {
  const views = useViews()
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
              const Icon = resolveIcon(v.icon)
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
        <section aria-labelledby="views-custom">
          <h2 id="views-custom" className="mb-2 px-1 text-micro text-muted">
            Your views
          </h2>
          <ul className="grid grid-cols-1 gap-2 min-[560px]:grid-cols-2">
            {views.custom.map((v) => {
              const Icon = resolveIcon(v.icon)
              return (
                <li key={v.id}>
                  <Link to="/views/$slug" params={{ slug: v.slug }} className={`${card} flex-row items-center gap-3`}>
                    <Preview layout={v.layout} className="h-14 w-20 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <Icon className="size-4 shrink-0 text-accent-fg" strokeWidth={1.75} aria-hidden="true" />
                        <span className="truncate text-[15px] leading-5 font-medium text-primary">{v.name}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-meta font-normal text-muted">{v.description || layoutName(v.layout)}</span>
                    </span>
                    {v.item_count > 0 && <span className="font-mono text-meta text-muted tabular">{v.item_count}</span>}
                  </Link>
                </li>
              )
            })}
            <li>
              <button type="button" onClick={openNewView} className="flex min-h-[76px] w-full items-center gap-3 rounded-lg border border-dashed border-default px-3 text-left text-[15px] text-secondary transition-colors hover:border-strong hover:bg-surface-hover hover:text-primary">
                <span className="flex size-8 items-center justify-center rounded-md bg-elevated">
                  <Plus className="size-4" strokeWidth={1.75} aria-hidden="true" />
                </span>
                New view
              </button>
            </li>
          </ul>
        </section>
      </div>
    </PageContainer>
  )
}
