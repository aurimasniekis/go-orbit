import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useRouterState } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Input, Textarea } from '@/components/ui/input'
import { announce } from '@/lib/announce'
import { errorMessage } from '@/lib/api/client'
import { qk } from '@/lib/api/queries'
import type { Folder } from '@/lib/api/types'
import { compactIconStyle, type IconStyle } from '@/lib/icon-style'
import { resolveStyledIcon } from '@/lib/styled-icon'
import { cn } from '@/lib/utils'
import { IconPicker } from './editor/sections'
import { getFolder } from './folder-api'
import { closeFolderDialog, useFolderDialog } from './folder-dialogs'
import { useFolderActions } from './folder-mutations'
import { useArrange } from './arrange-saver'
import { joinNames, useUserNames } from './share-people'
import { appendTo, descendantFolders, moveTargets, shareChange, type TreeNode } from './tree'
import { useViewTree } from './useViewTree'

/**
 * FolderDialogsHost mounts the folder dialogs (new and edit, Move to…, delete,
 * share). One host lives in the app shell; folder-dialogs.ts opens them.
 */
export function FolderDialogsHost() {
  const { dialog, seq } = useFolderDialog()
  const close = (o: boolean) => {
    if (!o) closeFolderDialog()
  }
  if (!dialog) return null
  switch (dialog.kind) {
    case 'new':
      return <FolderFormDialog key={seq} parentId={dialog.parentId} onOpenChange={close} />
    case 'edit':
      return <FolderFormDialog key={seq} folder={dialog.folder} onOpenChange={close} />
    case 'move':
      return <MoveToDialog key={seq} nodeId={dialog.node.id} onOpenChange={close} />
    case 'delete':
      return <DeleteFolderDialog key={seq} folderId={dialog.node.id} onOpenChange={close} />
    case 'share':
      return <ShareFolderDialog key={seq} folderId={dialog.folder.id} onOpenChange={close} />
  }
}

// ---- New and edit ---------------------------------------------------------------

function FolderFormDialog({ folder, parentId = '', onOpenChange }: { folder?: Folder; parentId?: string; onOpenChange: (o: boolean) => void }) {
  const actions = useFolderActions()
  const [name, setName] = React.useState(folder?.name ?? '')
  const [icon, setIcon] = React.useState(folder?.icon ?? 'folder')
  const [iconStyle, setIconStyle] = React.useState<IconStyle>(folder?.icon_style ?? {})
  const [description, setDescription] = React.useState(folder?.description ?? '')
  const [error, setError] = React.useState<string>()
  const [busy, setBusy] = React.useState(false)
  const formId = React.useId()

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const n = name.trim()
    if (!n) {
      setError('Give the folder a name.')
      return
    }
    setBusy(true)
    try {
      if (folder) await actions.update(folder, (i) => ({ ...i, name: n, icon, icon_style: compactIconStyle(iconStyle), description: description.trim() }))
      else await actions.create({ name: n, icon, icon_style: compactIconStyle(iconStyle), description: description.trim(), parent_id: parentId })
      onOpenChange(false)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent
        title={folder ? 'Edit folder' : 'New folder'}
        footer={
          <>
            <Button onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" form={formId} variant="primary" disabled={busy}>
              {busy ? 'Saving…' : folder ? 'Save' : 'Create folder'}
            </Button>
          </>
        }
      >
        <form id={formId} onSubmit={submit} className="flex flex-col gap-4">
          <div className="flex items-end gap-3">
            <IconPicker value={icon} onChange={setIcon} iconStyle={iconStyle} onStyleChange={setIconStyle} />
            <Field label="Name" className="min-w-0 flex-1" error={error} required>
              {(p) => <Input {...p} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoFocus placeholder="Trips" />}
            </Field>
          </div>
          <Field label="Description" hint="Shown at the top of the folder page.">
            {(p) => <Textarea {...p} value={description} minRows={2} maxRows={5} onChange={(e) => setDescription(e.target.value)} />}
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Arrow keys move the choice through the enabled targets (radio group behaviour); Home and End jump. */
function onRadioKey(e: React.KeyboardEvent<HTMLElement>, targets: { folder: { id: string } | null; disabled?: unknown }[], id: string | null, set: (v: string | null) => void) {
  const keys = ['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'Home', 'End']
  if (!keys.includes(e.key)) return
  const ok = targets.filter((t) => !t.disabled)
  if (ok.length === 0) return
  e.preventDefault()
  const at = ok.findIndex((t) => (t.folder?.id ?? null) === id)
  const next = e.key === 'Home' ? 0 : e.key === 'End' ? ok.length - 1 : e.key === 'ArrowDown' || e.key === 'ArrowRight' ? (at + 1) % ok.length : (at <= 0 ? ok.length : at) - 1
  const t = ok[next]
  if (!t) return
  set(t.folder?.id ?? null)
  const group = e.currentTarget.parentElement
  requestAnimationFrame(() => (group?.querySelectorAll<HTMLElement>('[role="radio"]:not([aria-disabled])')[next])?.focus())
}

// ---- Move to… ---------------------------------------------------------------------

function MoveToDialog({ nodeId, onOpenChange }: { nodeId: string; onOpenChange: (o: boolean) => void }) {
  const tree = useViewTree()
  const arrange = useArrange()
  const { names } = useUserNames()
  const node: TreeNode | undefined = tree.folders.get(nodeId) ?? tree.views.get(nodeId)
  const [choice, setChoice] = React.useState<string | null | undefined>(undefined)
  const [busy, setBusy] = React.useState(false)
  const targets = React.useMemo(() => (node ? moveTargets(tree, node) : []), [tree, node])
  if (!node) return null
  const firstEnabled = targets.find((t) => !t.disabled)
  const label = node.kind === 'folder' ? node.folder.name : node.view.name
  const target = choice === undefined ? undefined : choice === null ? null : tree.folders.get(choice)
  const change = target !== undefined ? shareChange(tree, node, target) : { gain: [], lose: [] }

  const move = async () => {
    if (target === undefined) return
    setBusy(true)
    const ok = await arrange(appendTo(tree, node, target))
    setBusy(false)
    if (ok) {
      announce(`Moved ${label} to ${target ? target.folder.name : 'the top level'}.`, 'success')
      onOpenChange(false)
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent
        title={`Move ${label}`}
        description="Choose where it goes."
        footer={
          <>
            <Button onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button variant="primary" onClick={move} disabled={busy || target === undefined}>
              {change.gain.length > 0 ? 'Move and share' : 'Move'}
            </Button>
          </>
        }
      >
        <div role="radiogroup" aria-label="Move to" className="flex flex-col gap-px">
          {targets.map((t) => {
            const id = t.folder?.id ?? null
            const on = choice === id
            const Icon = t.folder ? resolveStyledIcon(t.folder.folder.icon || 'folder', t.folder.folder.icon_style) : resolveStyledIcon('layers', null)
            return (
              <button
                key={id ?? 'top'}
                type="button"
                role="radio"
                aria-checked={on}
                aria-disabled={t.disabled ? true : undefined}
                onClick={() => !t.disabled && setChoice(id)}
                tabIndex={on || (choice === undefined && t === firstEnabled) ? 0 : -1}
                onKeyDown={(e) => onRadioKey(e, targets, id, setChoice)}
                style={{ paddingLeft: `${0.625 + Math.min(t.level, 4) * 0.875}rem` }}
                className={cn(
                  'flex min-h-11 items-center gap-2.5 rounded-md pr-2.5 text-left text-[14px] text-secondary transition-colors md:min-h-9',
                  t.disabled ? 'cursor-not-allowed opacity-50' : 'hover:bg-surface-hover hover:text-primary',
                  on && 'bg-surface-hover text-primary ring-1 ring-accent/60',
                )}
              >
                <Icon className="size-4 shrink-0 text-muted" strokeWidth={1.75} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{t.folder ? t.folder.folder.name : 'Top level'}</span>
                {t.disabled && <span className="shrink-0 text-meta text-muted">{t.disabled}</span>}
              </button>
            )
          })}
        </div>
        {change.gain.length > 0 && (
          <p role="status" className="mt-3 rounded-md border border-subtle bg-elevated px-3 py-2 text-[13px] text-secondary">
            Moving {label} into {target?.folder.name} shares it with {names(change.gain)}.
          </p>
        )}
        {change.lose.length > 0 && (
          <p role="status" className="mt-3 rounded-md border border-subtle bg-elevated px-3 py-2 text-[13px] text-secondary">
            {names(change.lose)} will no longer see {label}.
          </p>
        )}
      </DialogContent>
    </Dialog>
  )
}

// ---- Delete -------------------------------------------------------------------------

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`

function DeleteFolderDialog({ folderId, onOpenChange }: { folderId: string; onOpenChange: (o: boolean) => void }) {
  const tree = useViewTree()
  const actions = useFolderActions()
  const node = tree.folders.get(folderId)
  const { names } = useUserNames()
  const detail = useQuery({ queryKey: qk.viewFolder(folderId), queryFn: ({ signal }) => getFolder(folderId, signal) })
  const [deleteViews, setDeleteViews] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const checkId = React.useId()
  const navigate = useNavigate()
  const path = useRouterState({ select: (s) => s.location.pathname })
  if (!node) return null
  const sub = detail.data?.subtree
  const own = sub?.own_views ?? 0
  const other = sub?.other_views ?? 0
  const folders = sub?.folders ?? descendantFolders(node).length
  const parent = node.parentId ? tree.folders.get(node.parentId)?.folder.name : undefined
  const to = parent ?? 'Views'
  const sharedOut = sub?.shared_out_views ?? 0
  const sharedWith = node.recipients.length > 0 ? names(node.recipients) : ''

  const run = async () => {
    setBusy(true)
    try {
      const r = await actions.remove(node.folder, deleteViews)
      const parts = [`Deleted ${node.folder.name}`]
      if (r.deleted_views.length) parts.push(plural(r.deleted_views.length, 'view') + ' deleted')
      const moved = r.moved_views.length + r.moved_folders.length
      if (moved) parts.push(plural(moved, 'item') + ' moved up')
      announce(parts.join(' · ') + '.', 'success')
      onOpenChange(false)
      // On the page of the folder that is gone (or one below it): go up.
      if (path.startsWith('/folders/') && [node.id, ...descendantFolders(node).map((d) => d.id)].some((id) => path === `/folders/${id}`)) {
        void navigate(node.parentId ? { to: '/folders/$id', params: { id: node.parentId } } : { to: '/views' })
      }
    } catch (e) {
      announce(errorMessage(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  const moves = node.viewCount + node.folderCount
  return (
    <Dialog open onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent
        title={`Delete ${node.folder.name}?`}
        size="sm"
        role="alertdialog"
        footer={
          <>
            <Button onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button variant="danger" onClick={run} disabled={busy || detail.isFetching}>
              {busy ? 'Deleting…' : deleteViews ? 'Delete folder and views' : 'Delete folder'}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3 text-[13px] leading-5 text-secondary">
          {detail.isFetching ? (
            <p>Counting what is inside…</p>
          ) : deleteViews ? (
            <p>
              The folder, {plural(folders, 'subfolder')} and {plural(own, 'view')} of yours inside are deleted for good.
              {other > 0 && ` ${plural(other, 'view')} shared with you stay and move to ${to}.`}
            </p>
          ) : moves === 0 ? (
            <p>The folder is empty.</p>
          ) : (
            <p>
              {[node.viewCount > 0 && plural(node.viewCount, 'view'), node.folderCount > 0 && plural(node.folderCount, 'subfolder')].filter(Boolean).join(' and ')} directly inside move to {to}; subfolders keep what is in them. No view is deleted.
            </p>
          )}
          <label htmlFor={checkId} className={cn('flex items-start gap-2.5', own === 0 ? 'opacity-60' : 'cursor-pointer')}>
            <Checkbox id={checkId} checked={deleteViews} disabled={own === 0} onCheckedChange={(c) => setDeleteViews(c === true)} className="mt-0.5" />
            <span className="text-primary">Also delete the {own === 1 ? '1 view' : `${own} views`} inside</span>
          </label>
          {deleteViews && sharedOut > 0 && <p>{sharedOut === 1 ? '1 of these views is' : `${sharedOut} of these views are`} shared with other people, who lose {sharedOut === 1 ? 'it' : 'them'}.</p>}
          {sharedWith && <p>This folder is shared with {sharedWith}. They lose it{deleteViews ? ' and the deleted views' : ''}.</p>}
        </div>
      </DialogContent>
    </Dialog>
  )
}

// ---- Share ----------------------------------------------------------------------------

function ShareFolderDialog({ folderId, onOpenChange }: { folderId: string; onOpenChange: (o: boolean) => void }) {
  const tree = useViewTree()
  const actions = useFolderActions()
  const { people, names } = useUserNames()
  const node = tree.folders.get(folderId)
  const [chosen, setChosen] = React.useState<Set<string>>(() => new Set(node?.folder.shared_with ?? []))
  const [busy, setBusy] = React.useState(false)
  if (!node) return null
  const candidates = people.filter((p) => p.user_id && p.user_id !== tree.me)
  const inherited = node.sharedVia ? node.sharedVia.shared_with : []
  const unknown = [...chosen].filter((id) => !candidates.some((p) => p.user_id === id))

  const toggle = (id: string) =>
    setChosen((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const save = async () => {
    setBusy(true)
    try {
      await actions.update(node.folder, (i) => ({ ...i, shared_with: [...chosen] }))
      announce(chosen.size ? `Shared ${node.folder.name} with ${names([...chosen])}.` : `${node.folder.name} is no longer shared.`, 'success')
      onOpenChange(false)
    } catch (e) {
      announce(errorMessage(e), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent
        title={`Share ${node.folder.name}`}
        description="They see every view and subfolder inside, now and later, and can open and duplicate them. Only you can change them."
        footer={
          <>
            <Button onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button variant="primary" onClick={save} disabled={busy}>
              {busy ? 'Saving…' : 'Save'}
            </Button>
          </>
        }
      >
        {node.sharedVia && inherited.length > 0 && (
          <p className="mb-3 rounded-md border border-subtle bg-elevated px-3 py-2 text-[13px] text-secondary">Also shared via {node.sharedVia.name} with {names(inherited)}.</p>
        )}
        {candidates.length === 0 ? (
          <p className="text-[13px] text-muted">There is nobody to share with yet. People who have an Orbit account appear here.</p>
        ) : (
          <ul aria-label="People" className="flex flex-col gap-px">
            {candidates.map((p) => {
              const id = p.user_id!
              return (
                <li key={p.id}>
                  <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2.5 text-[14px] text-primary hover:bg-surface-hover md:min-h-9">
                    <Checkbox checked={chosen.has(id)} onCheckedChange={() => toggle(id)} />
                    <span className="min-w-0 flex-1 truncate">{p.display_name || p.handle}</span>
                    <span className="text-meta text-muted">@{p.handle}</span>
                  </label>
                </li>
              )
            })}
          </ul>
        )}
        {unknown.length > 0 && <p className="mt-2 text-meta text-muted">Also shared with {joinNames([unknown.length === 1 ? '1 other person' : `${unknown.length} other people`])}.</p>}
      </DialogContent>
    </Dialog>
  )
}
