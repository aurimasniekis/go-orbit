import * as React from 'react'
import { useNavigate, useRouter, useSearch } from '@tanstack/react-router'

/**
 * The inspector is a search parameter on the current view route
 * (`/today?item=itm_…`), so it is linkable and the browser's Back closes it.
 * View routes declare `validateSearch: validateItemSearch`.
 */
export interface ItemSearch {
  item?: string
}

const ID_RE = /^itm_[0-9A-Za-z]{1,64}$/

export function validateItemSearch(search: Record<string, unknown>): ItemSearch {
  const v = search.item
  return typeof v === 'string' && ID_RE.test(v) ? { item: v } : {}
}

/** The path for which this tab pushed the history entry that opened the inspector. */
let pushedOn: string | null = null

export function useInspectorParam() {
  const item = useSearch({ strict: false, select: (s) => (s as ItemSearch).item })
  const navigate = useNavigate()
  const router = useRouter()

  const setItem = React.useCallback(
    (id: string | undefined, replace: boolean) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the same search key on every view route
      void navigate({ to: '.', search: ((prev: Record<string, unknown>) => ({ ...prev, item: id })) as any, replace, resetScroll: false })
    },
    [navigate],
  )

  const open = React.useCallback(
    (id: string) => {
      if (id === item) return
      const replace = !!item
      if (!replace) pushedOn = router.state.location.pathname
      setItem(id, replace)
    },
    [item, router, setItem],
  )

  const close = React.useCallback(() => {
    if (!item) return
    // Opened here with a push: going back restores the exact previous entry (and Forward reopens it).
    if (pushedOn !== null && pushedOn === router.state.location.pathname && router.history.canGoBack()) {
      pushedOn = null
      router.history.back()
      return
    }
    pushedOn = null
    setItem(undefined, true)
  }, [item, router, setItem])

  return { itemId: item, open, close }
}
