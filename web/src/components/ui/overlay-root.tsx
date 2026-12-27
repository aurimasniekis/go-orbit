import * as React from 'react'

interface OverlayState {
  open: boolean
  setOpen: (open: boolean) => void
}

export const OverlayContext = React.createContext<OverlayState>({ open: false, setOpen: () => {} })

export interface OverlayRootProps {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  children: React.ReactNode
}

/** useOverlayRoot holds controlled or uncontrolled open state for Dialog and Sheet. */
export function useOverlayRoot({ open, defaultOpen, onOpenChange }: Omit<OverlayRootProps, 'children'>): OverlayState {
  const [inner, setInner] = React.useState(defaultOpen ?? false)
  const controlled = open !== undefined
  const value = controlled ? open : inner
  const cb = React.useRef(onOpenChange)
  React.useEffect(() => {
    cb.current = onOpenChange
  })
  const setOpen = React.useCallback(
    (o: boolean) => {
      if (!controlled) setInner(o)
      cb.current?.(o)
    },
    [controlled],
  )
  return React.useMemo(() => ({ open: value, setOpen }), [value, setOpen])
}

/** keepOpenOnToast is for onInteractOutside: a toast's Undo belongs to what was just done in the overlay, so using it keeps the overlay open. */
export function keepOpenOnToast(e: Pick<Event, 'target' | 'preventDefault'>) {
  if ((e.target as Element | null)?.closest?.('[data-sonner-toaster]')) e.preventDefault()
}
