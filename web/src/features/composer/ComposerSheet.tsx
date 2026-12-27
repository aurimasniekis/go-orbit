import * as React from 'react'
import { Dialog as D } from 'radix-ui'
import { Sparkles, X } from 'lucide-react'
import { IconButton } from '@/components/ui/button'
import { keepOpenOnToast } from '@/components/ui/overlay-root'
import { Sheet, SheetContent } from '@/components/ui/sheet'
import { useKeyboardInset } from '@/lib/keyboard'
import { useOverlayEscape } from '@/lib/overlay-stack'
import { useIsMobile } from '@/lib/platform'
import { closeComposer, openComposer, useComposer } from './composer-store'

const loadComposer = () => import('./Composer')
const Composer = React.lazy(loadComposer)

/**
 * ComposerSheet is the one composer surface in the shell: a centred floating
 * card on desktop and a bottom sheet that rides above the keyboard on phones.
 * Opened with `c`, Quick capture, the palette or the capture bar. Closing
 * (Escape, outside click, the close button) never asks: the draft stays.
 */
export function ComposerSheet() {
  const open = useComposer((s) => s.open)
  const intent = useComposer((s) => s.intent)
  const mobile = useIsMobile()
  const closePopup = React.useRef<(() => boolean) | null>(null)

  // Load the editor while the app is idle so `c` opens instantly.
  React.useEffect(() => {
    const idle = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 1500))
    idle(() => void loadComposer())
  }, [])

  /** Escape first closes an open autocomplete list, then the composer. */
  const requestClose = React.useCallback(() => {
    if (closePopup.current?.()) return
    closeComposer()
  }, [])
  const onOpenChange = (o: boolean) => (o ? openComposer() : requestClose())

  const body = (
    <React.Suspense fallback={<div className="h-40" aria-busy="true" />}>
      <Composer mobile={mobile} intent={intent} onPopupCloser={(fn) => (closePopup.current = fn)} />
    </React.Suspense>
  )

  if (mobile) return <MobileComposer open={open} onOpenChange={onOpenChange}>{body}</MobileComposer>

  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <DesktopContent open={open} onEscape={requestClose}>
        {body}
      </DesktopContent>
    </D.Root>
  )
}

function DesktopContent({ open, onEscape, children }: { open: boolean; onEscape: () => void; children: React.ReactNode }) {
  useOverlayEscape(open, onEscape)
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-50 bg-scrim data-[state=closed]:animate-fade-out data-[state=open]:animate-fade-in" />
      <D.Content
        aria-describedby={undefined}
        onEscapeKeyDown={(e) => e.preventDefault()}
        onInteractOutside={keepOpenOnToast}
        onOpenAutoFocus={(e) => e.preventDefault()}
        data-composer=""
        // No transform on the card: CodeMirror positions its autocomplete with
        // position: fixed, which a transformed ancestor would break.
        className="fixed inset-x-0 top-[12vh] z-50 mx-auto flex max-h-[76vh] w-[min(640px,calc(100vw-2rem))] flex-col overflow-hidden rounded-xl bg-surface shadow-float outline-none data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in"
      >
        <div className="flex shrink-0 items-center gap-2.5 px-5 pt-4 pb-3">
          <Sparkles className="size-4 shrink-0 text-accent-fg" strokeWidth={1.75} aria-hidden="true" />
          <D.Title className="text-[15px] leading-6 font-semibold tracking-[-0.01em] text-primary">New item</D.Title>
          <D.Close asChild>
            <IconButton label="Close" icon={<X />} size="icon-sm" className="-mr-1.5 ml-auto" tooltip={false} />
          </D.Close>
        </div>
        {children}
      </D.Content>
    </D.Portal>
  )
}

function MobileComposer({ open, onOpenChange, children }: { open: boolean; onOpenChange: (o: boolean) => void; children: React.ReactNode }) {
  const { inset, height } = useKeyboardInset()
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        title="New item"
        data-composer=""
        onOpenAutoFocus={(e) => e.preventDefault()}
        bodyClassName="flex flex-col px-0 pb-0 overflow-hidden"
        style={{ bottom: inset, maxHeight: Math.max(240, height - 8), transition: 'bottom 120ms ease-out' }}
      >
        {children}
      </SheetContent>
    </Sheet>
  )
}
