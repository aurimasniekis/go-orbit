import * as React from 'react'
import { useWindowVirtualizer } from '@tanstack/react-virtual'
import { Spinner } from '@/components/ui/feedback'
import { useIsMobile } from '@/lib/platform'
import { buildRows } from '../../grouping'
import type { LayoutProps } from '../types'
import { GroupHeader, groupField } from './GroupHeader'
import { ItemRow } from './ItemRow'

/**
 * ListLayout: grouped item rows, virtualised against the window scroll so
 * long views stay fast. Rows are measured (titles, previews and chips vary).
 */
export function ListLayout(p: LayoutProps) {
  const mobile = useIsMobile()
  const rows = React.useMemo(() => buildRows(p.groups, p.collapsed), [p.groups, p.collapsed])
  const listRef = React.useRef<HTMLDivElement>(null)
  const [margin, setMargin] = React.useState(0)

  React.useLayoutEffect(() => {
    const el = listRef.current
    if (!el) return
    const measure = () => setMargin(el.getBoundingClientRect().top + window.scrollY)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(document.body)
    return () => ro.disconnect()
  }, [])

  const v = useWindowVirtualizer({
    count: rows.length,
    estimateSize: (i) => (rows[i]?.type === 'header' ? 48 : 74),
    overscan: 8,
    scrollMargin: margin,
    getItemKey: (i) => {
      const r = rows[i]!
      return r.type === 'header' ? `h:${r.group.key}` : `i:${r.item.id}`
    },
  })

  // Keep the keyboard selection on screen.
  const selectedIndex = p.selectedId ? rows.findIndex((r) => r.type === 'item' && r.item.id === p.selectedId) : -1
  React.useEffect(() => {
    if (selectedIndex >= 0) v.scrollToIndex(selectedIndex, { align: 'auto' })
  }, [selectedIndex, v])

  // Fetch the next page when the end comes into view.
  const virtualItems = v.getVirtualItems()
  const last = virtualItems[virtualItems.length - 1]?.index ?? 0
  const { hasMore, fetchingMore, fetchMore } = p
  React.useEffect(() => {
    if (hasMore && !fetchingMore && last >= rows.length - 6) fetchMore()
  }, [hasMore, fetchingMore, fetchMore, last, rows.length])

  return (
    <div ref={listRef} data-item-list="" aria-label="Items" role="region">
      <div className="relative w-full" style={{ height: v.getTotalSize() }}>
        {virtualItems.map((vi) => {
          const r = rows[vi.index]!
          const isFirst = r.type === 'header' && vi.index === 0
          return (
            <div
              key={vi.key}
              data-index={vi.index}
              ref={v.measureElement}
              className="absolute top-0 left-0 w-full"
              style={{ transform: `translateY(${vi.start - v.options.scrollMargin}px)` }}
            >
              {r.type === 'header' ? (
                <GroupHeader group={r.group} collapsed={r.collapsed} first={isFirst} onToggle={() => p.onToggleGroup(r.group.key)} field={groupField(p.groupBy, p.labelKeys)} />
              ) : (
                <div className="pb-1.5">
                  <ItemRow
                    item={r.item}
                    selected={r.item.id === p.selectedId}
                    labelKeys={p.labelKeys}
                    fields={p.fields}
                    groupBy={p.groupBy}
                    actions={p.actions}
                    onOpen={p.onOpen}
                    onSelect={p.onSelect}
                    onToggleDone={p.onToggleDone}
                    mobile={mobile}
                    now={p.now}
                  />
                </div>
              )}
            </div>
          )
        })}
      </div>
      {fetchingMore && (
        <div className="flex justify-center py-4">
          <Spinner label="Loading more items" />
        </div>
      )}
    </div>
  )
}
