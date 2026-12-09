import type { Folder, View } from '@/lib/api/types'
import type { Arrangement } from './folder-api'

/**
 * The view tree: folders and custom views as the signed-in user sees them
 * (docs/contracts/core-api.md "View folders"). The API gives flat lists:
 * a folder has parent_id, a view has folder_id, both already in the caller's
 * tree (a folder shared with you sits where you placed it; below it you see
 * the owner's folders). This builds the nested, ordered tree the sidebar,
 * the Views tab, the folder page, the palette and the pickers share.
 */

/** MAX_DEPTH is how many levels of your own folders nest (the server enforces it; the UI disables the moves that would exceed it). */
export const MAX_DEPTH = 4

export interface FolderNode {
  kind: 'folder'
  id: string
  folder: Folder
  /** The folder it is in; null at the top level. */
  parentId: string | null
  /** 1 at the top level. A shared folder placed in your own folders can sit deeper than MAX_DEPTH. */
  depth: number
  children: TreeNode[]
  /** Yours, not shared with you. Only yours can be edited, shared or deleted. */
  mine: boolean
  /** A folder shared with you, at the top of the share: you can place it in your own folders. */
  shareRoot: boolean
  /** User ids who see this folder: its own shared_with and every folder above it (yours only). */
  recipients: string[]
  /** The nearest folder above that shares this one (yours only). */
  sharedVia: Folder | null
  /** Subfolders directly inside. */
  folderCount: number
  /** Views directly inside. */
  viewCount: number
}

export interface ViewNode {
  kind: 'view'
  id: string
  view: View
  parentId: string | null
  depth: number
  mine: boolean
  /** You may file it elsewhere: yours, or shared with you outside a folder shared with you. */
  movable: boolean
  recipients: string[]
  sharedVia: Folder | null
}

export type TreeNode = FolderNode | ViewNode

export interface ViewTree {
  roots: TreeNode[]
  folders: Map<string, FolderNode>
  views: Map<string, ViewNode>
  /** Every folder in tree order (each followed by what is below it). */
  flat: FolderNode[]
}

/** nocase compares like SQLite's NOCASE collation: ASCII letters fold, the rest compares by UTF-8 bytes (code point order). */
export function nocase(a: string, b: string): number {
  const x = Array.from(a, (c) => c.replace(/[A-Z]/, (u) => u.toLowerCase()).codePointAt(0)!)
  const y = Array.from(b, (c) => c.replace(/[A-Z]/, (u) => u.toLowerCase()).codePointAt(0)!)
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return (x[i] ?? 0) - (y[i] ?? 0)
  return x.length - y.length
}

/** The server's order: position, then name (NOCASE), then id bytes. */
export const byOrder = <T extends { position: number; name: string; id: string }>(a: T, b: T) => a.position - b.position || nocase(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

function union(...lists: readonly (readonly string[])[]): string[] {
  return [...new Set(lists.flat())]
}

/**
 * buildViewTree nests folders and custom views. Folders come first in a
 * folder, then views, each by position, name, id. A parent or folder that
 * is not in the lists (stale cache) puts the entry at the top level.
 */
export function buildViewTree(views: readonly View[], folders: readonly Folder[], me: string | undefined): ViewTree {
  const folderById = new Map(folders.map((f) => [f.id, f]))
  const kidsF = new Map<string | null, Folder[]>()
  const kidsV = new Map<string | null, View[]>()
  const push = <T,>(m: Map<string | null, T[]>, k: string | null, v: T) => {
    const l = m.get(k)
    if (l) l.push(v)
    else m.set(k, [v])
  }
  for (const f of folders) push(kidsF, f.parent_id && f.parent_id !== f.id && folderById.has(f.parent_id) ? f.parent_id : null, f)
  for (const v of views) if (!v.system) push(kidsV, v.folder_id && folderById.has(v.folder_id) ? v.folder_id : null, v)

  const outF = new Map<string, FolderNode>()
  const outV = new Map<string, ViewNode>()
  const flat: FolderNode[] = []
  const seen = new Set<string>()

  const build = (parentId: string | null, depth: number, parentMine: boolean, inherited: string[], via: Folder | null): TreeNode[] => {
    const nodes: TreeNode[] = []
    for (const f of [...(kidsF.get(parentId) ?? [])].sort(byOrder)) {
      if (seen.has(f.id)) continue
      seen.add(f.id)
      const mine = !me || f.owner_id === me
      const own = mine ? f.shared_with : []
      const node: FolderNode = {
        kind: 'folder',
        id: f.id,
        folder: f,
        parentId,
        depth,
        children: [],
        mine,
        shareRoot: f.share_root,
        recipients: mine ? union(inherited, own) : [],
        sharedVia: mine ? via : null,
        folderCount: 0,
        viewCount: 0,
      }
      outF.set(f.id, node)
      flat.push(node)
      node.children = build(f.id, depth + 1, mine, node.recipients, own.length > 0 ? f : via)
      node.folderCount = node.children.filter((c) => c.kind === 'folder').length
      node.viewCount = node.children.length - node.folderCount
      nodes.push(node)
    }
    for (const v of [...(kidsV.get(parentId) ?? [])].sort(byOrder)) {
      const mine = !me || v.owner_id === me
      const node: ViewNode = {
        kind: 'view',
        id: v.id,
        view: v,
        parentId,
        depth,
        mine,
        movable: mine || parentMine,
        recipients: union(parentMine ? inherited : [], mine ? v.shared_with : []),
        sharedVia: parentMine ? via : null,
      }
      outV.set(v.id, node)
      nodes.push(node)
    }
    return nodes
  }
  const roots = build(null, 1, true, [], null)
  return { roots, folders: outF, views: outV, flat }
}

/** childrenOf lists what is directly in a folder (null: the top level). */
export function childrenOf(tree: ViewTree, folderId: string | null): TreeNode[] {
  return folderId ? (tree.folders.get(folderId)?.children ?? []) : tree.roots
}

/** ancestorsOf lists the folders above a node, top level first. */
export function ancestorsOf(tree: ViewTree, node: TreeNode): FolderNode[] {
  const out: FolderNode[] = []
  let p = node.parentId ? tree.folders.get(node.parentId) : undefined
  while (p) {
    out.unshift(p)
    p = p.parentId ? tree.folders.get(p.parentId) : undefined
  }
  return out
}

/** pathLabel shows where a node is: "Travel / Japan" ("" at the top level). */
export function pathLabel(tree: ViewTree, node: TreeNode): string {
  return ancestorsOf(tree, node)
    .map((f) => f.folder.name)
    .join(' / ')
}

/** descendantFolders lists the folders below a folder, at any depth. */
export function descendantFolders(node: FolderNode): FolderNode[] {
  const out: FolderNode[] = []
  for (const c of node.children) {
    if (c.kind !== 'folder') continue
    out.push(c, ...descendantFolders(c))
  }
  return out
}

/** subtreeViews lists the views in a folder and below. */
export function subtreeViews(node: FolderNode): ViewNode[] {
  return node.children.flatMap((c) => (c.kind === 'view' ? [c] : subtreeViews(c)))
}

/** height is the number of folder levels in a folder's subtree, itself included (1 for a folder without subfolders). */
export function height(node: FolderNode): number {
  return 1 + Math.max(0, ...node.children.map((c) => (c.kind === 'folder' ? height(c) : 0)))
}

export interface MoveTarget {
  /** null is the top level. */
  folder: FolderNode | null
  /** 0 for the top level, 1.. for folders: the indent. */
  level: number
  /** Why it cannot be chosen; undefined when it can. */
  disabled?: string
}

/**
 * moveTargets lists where a node can go: the top level and your own
 * folders, in tree order, each marked when it cannot be chosen (the node
 * itself and what is inside it, where it already is, past the depth limit).
 */
export function moveTargets(tree: ViewTree, mover: TreeNode): MoveTarget[] {
  const inside = new Set<string>()
  if (mover.kind === 'folder') {
    inside.add(mover.id)
    for (const d of descendantFolders(mover)) inside.add(d.id)
  }
  const h = mover.kind === 'folder' && mover.mine ? height(mover) : 0
  const out: MoveTarget[] = [{ folder: null, level: 0, disabled: mover.parentId === null ? 'Already here' : undefined }]
  for (const f of tree.flat) {
    if (!f.mine) continue
    let disabled: string | undefined
    if (inside.has(f.id)) disabled = mover.id === f.id ? 'Cannot go into itself' : 'Cannot go inside itself'
    else if (mover.parentId === f.id) disabled = 'Already here'
    else if (f.depth + h > MAX_DEPTH) disabled = 'Too deep'
    out.push({ folder: f, level: f.depth, disabled })
  }
  return out
}

export interface ShareChange {
  /** User ids who start to see the node. */
  gain: string[]
  /** User ids who stop seeing it (their only way to it was the folder it leaves). */
  lose: string[]
}

/** shareChange says who gains or loses sight of a node of yours by moving it into `target` (null: top level). */
export function shareChange(tree: ViewTree, mover: TreeNode, target: FolderNode | null): ShareChange {
  if (!mover.mine) return { gain: [], lose: [] }
  const parent = mover.parentId ? tree.folders.get(mover.parentId) : undefined
  const before = parent?.recipients ?? []
  const after = target?.recipients ?? []
  const own = mover.kind === 'folder' ? mover.folder.shared_with : mover.view.shared_with
  const had = new Set([...before, ...own])
  const will = new Set([...after, ...own])
  return { gain: [...will].filter((u) => !had.has(u)), lose: [...had].filter((u) => !will.has(u)) }
}

/** isOwnFolder tells whether a folder node can take things (yours; a shared folder is read-only). */
export function canTake(node: FolderNode | null): boolean {
  return !node || node.mine
}

/**
 * appendTo is the arrangement that puts `mover` last in `target`'s folders or
 * views, after what is there (arrange-views lists the new order of the children).
 */
export function appendTo(tree: ViewTree, mover: TreeNode, target: FolderNode | null): Arrangement {
  const kids = childrenOf(tree, target?.id ?? null).filter((c) => c.id !== mover.id)
  const folders = kids.filter((c) => c.kind === 'folder').map((c) => c.id)
  const views = kids.filter((c) => c.kind === 'view').map((c) => c.id)
  if (mover.kind === 'folder') folders.push(mover.id)
  else views.push(mover.id)
  return { folder_id: target?.id ?? '', folders, views }
}

/**
 * reorder is the arrangement after dragging one child over another (same
 * folder and same kind), or null when nothing changes or the folder is not
 * yours to arrange.
 */
export function reorder(tree: ViewTree, activeId: string, overId: string): Arrangement | null {
  const a = tree.folders.get(activeId) ?? tree.views.get(activeId)
  const o = tree.folders.get(overId) ?? tree.views.get(overId)
  if (!a || !o || a.kind !== o.kind || a.parentId !== o.parentId) return null
  const parent = a.parentId ? tree.folders.get(a.parentId) : null
  if (parent && !parent.mine) return null
  const kids = childrenOf(tree, a.parentId)
  const same = kids.filter((c) => c.kind === a.kind)
  const from = same.findIndex((c) => c.id === a.id)
  const to = same.findIndex((c) => c.id === o.id)
  if (from < 0 || to < 0 || from === to) return null
  const [moved] = same.splice(from, 1)
  same.splice(to, 0, moved!)
  const ids = same.map((c) => c.id)
  const other = kids.filter((c) => c.kind !== a.kind).map((c) => c.id)
  return { folder_id: a.parentId ?? '', folders: a.kind === 'folder' ? ids : other, views: a.kind === 'view' ? ids : other }
}

/** applyArrangement shows the lists as they will be once the arrangement is saved (the optimistic copy of arrange-views). */
export function applyArrangement(views: View[], folders: Folder[], a: Arrangement): { views: View[]; folders: Folder[] } {
  const parent = a.folder_id || null
  const fpos = new Map(a.folders.map((id, i) => [id, i + 1]))
  const vpos = new Map(a.views.map((id, i) => [id, i + 1]))
  return {
    folders: folders.map((f) => (fpos.has(f.id) ? { ...f, parent_id: parent, position: fpos.get(f.id)! } : f)),
    views: views.map((v) => (vpos.has(v.id) && !v.system ? { ...v, folder_id: parent, position: vpos.get(v.id)! } : v)),
  }
}

/** visibleRows lists the rows of an expandable tree in order, descending only into the folders `isOpen` accepts. */
export function visibleRows(nodes: TreeNode[], isOpen: (id: string) => boolean): TreeNode[] {
  return nodes.flatMap((n) => (n.kind === 'folder' && isOpen(n.id) ? [n, ...visibleRows(n.children, isOpen)] : [n]))
}
