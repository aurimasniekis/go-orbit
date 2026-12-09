import * as React from 'react'
import { Sheet, SheetContent } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/feedback'
import { useIsMobile, useMediaQuery } from '@/lib/platform'
import { useShortcut } from '@/lib/shortcuts'
import { useItemEditor } from './useItemEditor'

const ItemDetail = React.lazy(() => import('./ItemDetail'))

/**
 * Where the inspector goes: a 400 px panel that pushes the content at
 * ≥ 1280 px, the same panel over a scrim below that, and a full-height
 * bottom sheet on phones (DESIGN.md "Layout").
 */
export type InspectorMode = 'push' | 'overlay' | 'sheet'

export const PUSH_QUERY = '(min-width: 1280px)'

export function useInspectorMode(): InspectorMode {
  const mobile = useIsMobile()
  const wide = useMediaQuery(PUSH_QUERY)
  return mobile ? 'sheet' : wide ? 'push' : 'overlay'
}

/** ItemInspector shows one item for editing; mount it with `key={itemId}`. */
export function ItemInspector({ itemId, onClose }: { itemId: string; onClose: () => void }) {
  const mode = useInspectorMode()
  const editor = useItemEditor(itemId)
  const title = editor.item?.title || 'Item'

  const close = React.useCallback(() => {
    void editor.flush()
    onClose()
    // Return focus to the row the item came from.
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-item-id="${CSS.escape(itemId)}"] a`)?.focus({ preventScroll: false }))
  }, [editor, itemId, onClose])

  const content = (
    <React.Suspense fallback={<FallbackSkeleton />}>
      <ItemDetail editor={editor} onClose={close} variant={mode === 'sheet' ? 'sheet' : 'panel'} />
    </React.Suspense>
  )

  if (mode === 'push') return <PushPanel title={title} onClose={close}>{content}</PushPanel>

  return (
    <Sheet open onOpenChange={(o) => !o && close()}>
      <SheetContent
        title={title}
        bare
        width={400}
        aria-label="Item details"
        className={mode === 'sheet' ? 'h-[calc(min(100dvh,var(--visual-height,100dvh))-env(safe-area-inset-top)-8px)] max-h-none' : undefined}
        bodyClassName="flex flex-col overflow-hidden p-0 px-0 pb-0"
      >
        {content}
      </SheetContent>
    </Sheet>
  )
}

/** PushPanel is the non-modal desktop panel: the list stays usable (j/k move through items) and Escape closes it. */
function PushPanel({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = React.useRef<HTMLElement>(null)
  useShortcut('escape', onClose, {
    description: 'Close item',
    scope: 'List',
    // Menus, selects and popovers inside the panel close themselves first.
    when: (e) => {
      const t = e.target as HTMLElement | null
      return !t?.closest?.('[data-radix-popper-content-wrapper], [role="menu"], [role="listbox"], [aria-expanded="true"]')
    },
  })
  React.useEffect(() => {
    ref.current?.focus({ preventScroll: true })
  }, [])
  return (
    <aside
      ref={ref}
      tabIndex={-1}
      aria-label={`Item details: ${title}`}
      className="fixed inset-y-0 right-0 z-30 flex w-[400px] flex-col border-l border-subtle bg-surface outline-none motion-safe:animate-sheet-right-in"
    >
      {children}
    </aside>
  )
}

function FallbackSkeleton() {
  return (
    <div className="flex flex-col gap-3 px-5 py-5" aria-busy="true">
      <Skeleton className="h-5 w-24" />
      <Skeleton className="mt-3 h-7 w-3/4" />
      <Skeleton className="h-4 w-full" />
    </div>
  )
}
