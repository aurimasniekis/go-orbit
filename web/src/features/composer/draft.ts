import type { RepeatBasis } from '@/features/items/repeat'
import type { DateRole } from './dates'

/**
 * The composer draft lives in localStorage so it survives closing the
 * composer and reloading the app. Only finished uploads are kept (an upload
 * in flight cannot resume after a reload).
 */

export interface DraftAttachment {
  id: string
  filename: string
  kind: string
  mime_type: string
  size_bytes: number
  thumb_url: string | null
  meta: Record<string, unknown>
}

export interface Draft {
  text: string
  /** Date and repeat phrases (normalised) the user dismissed. */
  dismissedDates: string[]
  /** "Count from" per repeat phrase, when the user changed it. */
  repeatBases?: Record<string, RepeatBasis>
  /** Due/start choice per date phrase, when the user changed it. */
  dateRoles: Record<string, DateRole>
  attachments: DraftAttachment[]
  /** Task or note, when the user used the switch; unset follows the view. */
  kind?: 'task' | 'note'
  /** The view's kind as shown when the draft was written; used while `kind` is unset. */
  viewKind?: 'task' | 'note'
  /** The view's starting text, while it is all there is. */
  startText?: string
}

export const DRAFT_KEY = 'orbit.composer.draft.v1'

export const emptyDraft = (): Draft => ({ text: '', dismissedDates: [], dateRoles: {}, attachments: [] })

/** isEmptyDraft: nothing the user wrote or attached (a view's untouched starting text counts as nothing). */
export function isEmptyDraft(d: Draft): boolean {
  return (!d.text.trim() || d.text === d.startText) && d.attachments.length === 0
}

function storage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage
  } catch {
    return undefined
  }
}

export function loadDraft(store: Storage | undefined = storage()): Draft {
  const raw = store?.getItem(DRAFT_KEY)
  if (!raw) return emptyDraft()
  try {
    const d = JSON.parse(raw) as Partial<Draft>
    return {
      text: typeof d.text === 'string' ? d.text : '',
      dismissedDates: Array.isArray(d.dismissedDates) ? d.dismissedDates.filter((x) => typeof x === 'string') : [],
      dateRoles: d.dateRoles && typeof d.dateRoles === 'object' ? d.dateRoles : {},
      ...(d.repeatBases && typeof d.repeatBases === 'object' ? { repeatBases: d.repeatBases } : {}),
      attachments: Array.isArray(d.attachments) ? d.attachments.filter((a) => a && typeof a.id === 'string') : [],
      ...(d.kind === 'task' || d.kind === 'note' ? { kind: d.kind } : {}),
      ...(d.viewKind === 'task' || d.viewKind === 'note' ? { viewKind: d.viewKind } : {}),
      ...(typeof d.startText === 'string' ? { startText: d.startText } : {}),
    }
  } catch {
    return emptyDraft()
  }
}

export function saveDraft(d: Draft, store: Storage | undefined = storage()): void {
  if (!store) return
  try {
    if (isEmptyDraft(d)) store.removeItem(DRAFT_KEY)
    else store.setItem(DRAFT_KEY, JSON.stringify(d))
  } catch {
    // Quota or private mode: the draft simply does not persist.
  }
}

export function clearDraft(store: Storage | undefined = storage()): void {
  store?.removeItem(DRAFT_KEY)
}
