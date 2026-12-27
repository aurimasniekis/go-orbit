import * as React from 'react'
import { toast } from 'sonner'
import { announce } from '@/lib/announce'
import { errorMessage } from '@/lib/api/client'
import { isQueued } from '@/lib/offline'
import { createFromComposer } from './api'
import { closeComposer, composerStore, openComposer } from './composer-store'
import { buildCreateInput } from './create'
import { isEmptyDraft } from './draft'
import { draftStore, resetDraft, restoreDraft, toDraft } from './state'
import { useAfterCreate, type SubmitOutcome } from './useAfterCreate'

export { createFromComposer }

const offlineNow = () => typeof navigator !== 'undefined' && navigator.onLine === false

/**
 * useComposerSubmit creates the item from the composer draft. The composer
 * clears at once (and closes unless `keepOpen`); if the server refuses, the
 * draft comes back so nothing typed is lost. Offline, the item is queued
 * ("Saved offline") and created when the connection returns; attachments
 * that did not upload are left out, since they need a connection.
 */
export function useComposerSubmit() {
  const after = useAfterCreate()
  return React.useCallback(
    (keepOpen: boolean): SubmitOutcome => {
      const s = draftStore.state
      const offline = offlineNow()
      const unsent = s.uploads.filter((u) => u.status === 'uploading' || u.status === 'error')
      if (!offline) {
        if (s.uploads.some((u) => u.status === 'uploading')) return { ok: false, error: 'Wait for the uploads to finish.' }
        if (s.uploads.some((u) => u.status === 'error')) return { ok: false, error: 'Remove or retry the upload that failed first.' }
      }
      const kind = s.kind ?? s.viewKind ?? composerStore.state.defaults.kind
      const built = buildCreateInput(s.text, {
        kind,
        now: new Date(),
        dismissedDates: s.dismissedDates,
        dateRoles: s.dateRoles,
        repeatBases: s.repeatBases,
        attachmentIds: s.uploads.flatMap((u) => (u.remote ? [u.remote.id] : [])),
      })
      if (!built.ok) return built
      // A refused draft comes back as what it was sent as, wherever it is reopened.
      const snapshot = { ...toDraft(s), viewKind: kind }
      resetDraft()
      if (!keepOpen) closeComposer()
      void createFromComposer(built.input).then(
        (item) => {
          if (!isQueued(item)) {
            after(item)
            return
          }
          if (unsent.length) {
            toast.info('Saved offline without its attachments.', {
              description: 'Attachments need a connection. Add them to the item once you are back online.',
              duration: 10_000,
            })
          } else {
            announce('Saved offline. It will sync when you are back online.', 'success')
          }
        },
        (e: unknown) => {
          if (isEmptyDraft(toDraft(draftStore.state))) {
            restoreDraft(snapshot)
            openComposer()
            announce(`Not created: ${errorMessage(e)}`, 'error')
          } else {
            toast.error(`Not created: ${errorMessage(e)}`, {
              duration: 15_000,
              action: { label: 'Restore draft', onClick: () => (restoreDraft(snapshot), openComposer()) },
            })
          }
        },
      )
      return { ok: true }
    },
    [after],
  )
}
