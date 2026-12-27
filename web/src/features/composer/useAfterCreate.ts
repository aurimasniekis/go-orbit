import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'
import { announce } from '@/lib/announce'
import { errorMessage } from '@/lib/api/client'
import { qk } from '@/lib/api/queries'
import { isQueued } from '@/lib/offline/items'
import { createFromComposer, type Item } from './api'
import { currentViewDefaults, openItem, withViewText } from './composer-store'

export type SubmitOutcome = { ok: true } | { ok: false; error: string }

/** Caches a new item can appear in. List keys belong to features/items; the composer only invalidates them. */
const AFFECTED = [qk.items, qk.views, ['label-keys'], ['tags'], ['mentions']] as const

export function useAfterCreate() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  return React.useCallback(
    (item: Item) => {
      for (const key of AFFECTED) void qc.invalidateQueries({ queryKey: key })
      toast.success(`Created “${item.title}”`, {
        action: { label: 'Open', onClick: () => openItem(item, (to, search, keep) => void navigate({ to, search: keep ? (prev: object) => ({ ...prev, ...search }) : search } as never)) },
      })
    },
    [qc, navigate],
  )
}

/**
 * useQuickCapture creates an item straight from one line of text (the
 * palette's ⌘↵). The parser and date reader load on first use, so the shell
 * bundle stays small. Offline it is queued like the composer's creates and
 * shows in its lists marked "Waiting to sync".
 */
export function useQuickCapture() {
  const after = useAfterCreate()
  return React.useCallback(
    async (text: string): Promise<SubmitOutcome> => {
      const { buildCreateInput } = await import('./create')
      const d = currentViewDefaults()
      const built = buildCreateInput(withViewText(text), { now: new Date(), kind: d.kind, repeats: false })
      if (!built.ok) return built
      try {
        const item = await createFromComposer(built.input)
        if (isQueued(item)) announce('Saved offline. It will sync when you are back online.', 'success')
        else after(item)
        return { ok: true }
      } catch (e) {
        return { ok: false, error: errorMessage(e) }
      }
    },
    [after],
  )
}
