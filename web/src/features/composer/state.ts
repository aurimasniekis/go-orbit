import { Store, useSelector } from '@tanstack/react-store'
import { ApiError, errorMessage } from '@/lib/api/client'
import { analyseAudio, type AudioMeta } from './audio'
import { deleteAttachment, listUnlinkedUploads, updateAttachmentMeta, uploadFile, type Attachment } from './api'
import type { DateRole } from './dates'
import { emptyDraft, isEmptyDraft, loadDraft, saveDraft, type Draft, type DraftAttachment } from './draft'

/**
 * The composer's working state outside React: the draft text, date choices
 * and uploads. It lives at module level so uploads keep going while the
 * composer is closed, and every change is written to localStorage.
 */

export type AttachmentKind = 'image' | 'audio' | 'video' | 'pdf' | 'file'

export interface Upload {
  localId: string
  filename: string
  mime: string
  size: number
  kind: AttachmentKind
  status: 'uploading' | 'done' | 'error'
  /** 0..1 while uploading. */
  progress: number
  /** Local object URL or the server thumbnail, for images. */
  previewUrl?: string
  remote?: DraftAttachment & { revision?: number }
  error?: string
  duration?: number
  waveform?: number[]
}

export interface ComposerDraft {
  text: string
  dismissedDates: string[]
  dateRoles: Record<string, DateRole>
  repeatBases?: Draft['repeatBases']
  uploads: Upload[]
  kind?: Draft['kind']
  viewKind?: Draft['viewKind']
  startText?: string
}

/** Create-item accepts at most this many attachment_ids. */
export const MAX_ATTACHMENTS = 20

export function kindOf(mime: string): AttachmentKind {
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('audio/')) return 'audio'
  if (mime.startsWith('video/')) return 'video'
  if (mime === 'application/pdf') return 'pdf'
  return 'file'
}

function fromDraft(d: Draft): ComposerDraft {
  return {
    text: d.text,
    dismissedDates: d.dismissedDates,
    dateRoles: d.dateRoles,
    repeatBases: d.repeatBases,
    kind: d.kind,
    viewKind: d.viewKind,
    startText: d.startText,
    uploads: d.attachments.map((a) => ({
      localId: a.id,
      filename: a.filename,
      mime: a.mime_type,
      size: a.size_bytes,
      kind: (['image', 'audio', 'video', 'pdf'].includes(a.kind) ? a.kind : 'file') as AttachmentKind,
      status: 'done',
      progress: 1,
      previewUrl: a.thumb_url ?? undefined,
      remote: a,
      duration: typeof a.meta.duration_sec === 'number' ? a.meta.duration_sec : undefined,
      waveform: Array.isArray(a.meta.waveform) ? (a.meta.waveform as number[]) : undefined,
    })),
  }
}

export function toDraft(s: ComposerDraft): Draft {
  return {
    text: s.text,
    dismissedDates: s.dismissedDates,
    dateRoles: s.dateRoles,
    ...(s.repeatBases ? { repeatBases: s.repeatBases } : {}),
    attachments: s.uploads.flatMap((u) => (u.status === 'done' && u.remote ? [u.remote] : [])),
    ...(s.kind ? { kind: s.kind } : {}),
    ...(s.viewKind ? { viewKind: s.viewKind } : {}),
    ...(s.startText ? { startText: s.startText } : {}),
  }
}

export const draftStore = new Store<ComposerDraft>(fromDraft(loadDraft()))
// Upload progress changes the state many times a second; write only real changes.
let saved = JSON.stringify(toDraft(draftStore.state))
draftStore.subscribe((s) => {
  const d = toDraft(s)
  const json = JSON.stringify(d)
  if (json === saved) return
  saved = json
  saveDraft(d)
})

export function useDraft<T>(select: (s: ComposerDraft) => T): T {
  return useSelector(draftStore, select)
}

export function setDraftText(text: string) {
  if (draftStore.state.text !== text) draftStore.setState((s) => ({ ...s, text }))
}

export function dismissDate(key: string) {
  draftStore.setState((s) => (s.dismissedDates.includes(key) ? s : { ...s, dismissedDates: [...s.dismissedDates, key] }))
}

export function setDateRole(key: string, role: DateRole) {
  draftStore.setState((s) => ({ ...s, dateRoles: { ...s.dateRoles, [key]: role } }))
}

export function setRepeatBasis(key: string, basis: NonNullable<Draft['repeatBases']>[string]) {
  draftStore.setState((s) => ({ ...s, repeatBases: { ...s.repeatBases, [key]: basis } }))
}

/** setDraftKind remembers the user's Task/Note switch with the draft. */
export function setDraftKind(kind: NonNullable<Draft['kind']>) {
  draftStore.setState((s) => ({ ...s, kind }))
}

/**
 * holdViewKind keeps a written draft the kind it was shown as, so reopening it
 * in another view does not change it. An empty draft follows the view again.
 */
export function holdViewKind(shown: NonNullable<Draft['kind']>) {
  const s = draftStore.state
  const viewKind = isEmptyDraft(toDraft(s)) && !s.uploads.length ? undefined : (s.viewKind ?? shown)
  if (viewKind !== s.viewKind) draftStore.setState((x) => ({ ...x, viewKind }))
}

/** setKindChoice puts back the Task/Note choice an undone or redone prefill goes with. */
export function setKindChoice(c: Pick<ComposerDraft, 'kind' | 'viewKind'>) {
  draftStore.setState((s) => ({ ...s, kind: c.kind, viewKind: c.viewKind }))
}

/** followViewKind forgets the draft's kind (a prefill replaced what it was chosen for). */
export function followViewKind() {
  draftStore.setState((s) => ({ ...s, kind: undefined, viewKind: undefined }))
}

/**
 * startDraft prepares an untouched draft for the view it was opened from: it
 * forgets an earlier switch and returns the text to start with. A draft the
 * user has written in is left alone (null).
 */
export function startDraft(viewText: string): string | null {
  const s = draftStore.state
  if (s.uploads.length || !isEmptyDraft(toDraft(s))) return null
  const text = viewText.trim() ? `${viewText.trim()} ` : ''
  draftStore.setState((x) => ({ ...x, kind: undefined, viewKind: undefined, startText: text || undefined }))
  return text
}

// ---- Uploads -----------------------------------------------------------------

const files = new Map<string, File>()
const aborts = new Map<string, () => void>()
let seq = 0

function patchUpload(localId: string, patch: Partial<Upload>) {
  draftStore.setState((s) => ({ ...s, uploads: s.uploads.map((u) => (u.localId === localId ? { ...u, ...patch } : u)) }))
}

function toRemote(a: Attachment): Upload['remote'] {
  return {
    id: a.id,
    filename: a.filename,
    kind: a.kind,
    mime_type: a.mime_type,
    size_bytes: a.size_bytes,
    thumb_url: a.thumb_url ?? null,
    meta: a.meta ?? {},
    revision: a.revision,
  }
}

async function run(localId: string, file: File) {
  const handle = uploadFile(file, (p) => patchUpload(localId, { progress: p }))
  aborts.set(localId, handle.abort)
  const audio: Promise<AudioMeta | null> = kindOf(file.type) === 'audio' ? analyseAudio(file) : Promise.resolve(null)
  void audio.then((m) => m && patchUpload(localId, { duration: m.duration_sec, waveform: m.waveform }))
  let att: Attachment
  try {
    att = await handle.promise
  } catch (e) {
    aborts.delete(localId)
    if ((e as Error).name === 'AbortError') return
    const msg = e instanceof ApiError && e.code === 'too_large' ? 'Too large to upload' : errorMessage(e)
    patchUpload(localId, { status: 'error', error: msg })
    return
  }
  aborts.delete(localId)
  if (!draftStore.state.uploads.some((u) => u.localId === localId)) {
    // Removed while the last bytes were in flight.
    void deleteAttachment(att.id).catch(() => {})
    return
  }
  files.delete(localId)
  const kind = (['image', 'audio', 'video', 'pdf'].includes(att.kind) ? att.kind : 'file') as AttachmentKind
  patchUpload(localId, { status: 'done', progress: 1, remote: toRemote(att), kind })
  const meta = await audio
  if (meta && kind === 'audio') {
    try {
      const updated = await updateAttachmentMeta(att.id, att.revision, { duration_sec: meta.duration_sec, waveform: meta.waveform })
      patchUpload(localId, { remote: toRemote(updated) })
    } catch {
      // The duration still shows locally; the server copy simply lacks it.
    }
  }
}

/** addFiles starts uploading files right away; returns how many were accepted. */
export function addFiles(list: File[]): number {
  const room = MAX_ATTACHMENTS - draftStore.state.uploads.length
  const accepted = list.slice(0, Math.max(0, room))
  const added: Upload[] = accepted.map((f) => {
    const localId = `local-${Date.now().toString(36)}-${(seq++).toString(36)}`
    files.set(localId, f)
    const kind = kindOf(f.type)
    return {
      localId,
      filename: f.name || (kind === 'image' ? 'image' : 'file'),
      mime: f.type,
      size: f.size,
      kind,
      status: 'uploading',
      progress: 0,
      previewUrl: kind === 'image' ? URL.createObjectURL(f) : undefined,
    }
  })
  if (!added.length) return 0
  draftStore.setState((s) => ({ ...s, uploads: [...s.uploads, ...added] }))
  for (const u of added) void run(u.localId, files.get(u.localId)!)
  return added.length
}

export function retryUpload(localId: string) {
  const f = files.get(localId)
  if (!f) return
  patchUpload(localId, { status: 'uploading', progress: 0, error: undefined })
  void run(localId, f)
}

function release(u: Upload) {
  if (u.previewUrl?.startsWith('blob:')) URL.revokeObjectURL(u.previewUrl)
  files.delete(u.localId)
  aborts.get(u.localId)?.()
  aborts.delete(u.localId)
}

/** removeUpload cancels or deletes an upload that has not been attached to an item yet. */
export function removeUpload(localId: string) {
  const u = draftStore.state.uploads.find((x) => x.localId === localId)
  if (!u) return
  release(u)
  if (u.status === 'done' && u.remote) void deleteAttachment(u.remote.id).catch(() => {})
  draftStore.setState((s) => ({ ...s, uploads: s.uploads.filter((x) => x.localId !== localId) }))
}

/** resetDraft empties the composer after a create; the uploads now belong to the item. */
export function resetDraft() {
  for (const u of draftStore.state.uploads) release(u)
  draftStore.setState(() => fromDraft(emptyDraft()))
}

/** restoreDraft puts a draft back (a create that failed after the composer was cleared). */
export function restoreDraft(d: Draft) {
  draftStore.setState(() => fromDraft(d))
}

/**
 * pruneStaleUploads drops restored uploads the server no longer has as
 * unlinked (purged after 24 hours, or linked elsewhere).
 */
export async function pruneStaleUploads(signal?: AbortSignal) {
  const restored = draftStore.state.uploads.filter((u) => u.status === 'done' && u.remote && !files.has(u.localId))
  if (!restored.length) return
  let live: Set<string>
  try {
    live = new Set((await listUnlinkedUploads(signal)).map((a) => a.id))
  } catch {
    return
  }
  const stale = restored.filter((u) => !live.has(u.remote!.id)).map((u) => u.localId)
  if (stale.length) draftStore.setState((s) => ({ ...s, uploads: s.uploads.filter((u) => !stale.includes(u.localId)) }))
}
