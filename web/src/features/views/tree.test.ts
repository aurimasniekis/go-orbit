import { describe, expect, it } from 'vitest'
import type { Folder, View } from '@/lib/api/types'
import { MAX_DEPTH, ancestorsOf, appendTo, applyArrangement, buildViewTree, byOrder, height, moveTargets, pathLabel, reorder, shareChange, subtreeViews, visibleRows } from './tree'

const ME = 'usr_me'
const ALEX = 'usr_alex'
const SAM = 'usr_sam'
const OWNER = 'usr_owner'

function folder(id: string, over: Partial<Folder> = {}): Folder {
  return { id, name: id, owner_id: ME, parent_id: null, position: 1, depth: 1, icon: '', icon_style: {}, description: '', share_root: false, shared_with: [], revision: 1, view_count: 0, created_at: '', updated_at: '', ...over }
}
function view(id: string, over: Partial<View> = {}): View {
  return { id, slug: id, name: id, owner_id: ME, folder_id: null, position: 1, system: false, shared_with: [], item_count: 0, revision: 1, ...over } as View
}

describe('byOrder', () => {
  const row = (name: string, id: string, position = 1) => ({ name, id, position })
  it('matches the server: position, NOCASE name, then id bytes', () => {
    const rows = [row('b', 'x2'), row('Banana', 'x1'), row('apple', 'x3'), row('Apple', 'x0'), row('z', 'y', 0), row('é', 'x4'), row('Z', 'x5')]
    expect([...rows].sort(byOrder).map((r) => r.id)).toEqual(['y', 'x0', 'x3', 'x2', 'x1', 'x5', 'x4'])
  })
  it('compares uppercase ids by bytes and folds only ASCII case', () => {
    expect(byOrder(row('a', 'B'), row('a', 'a'))).toBeLessThan(0)
    expect(byOrder(row('_', 'i'), row('a', 'i'))).toBeLessThan(0)
  })
})

describe('buildViewTree', () => {
  it('nests folders and views, folders first, each by position, name, id', () => {
    const t = buildViewTree(
      [view('b', { position: 2 }), view('a', { position: 2 }), view('in-trips', { folder_id: 'trips' }), view('first', { position: 1 })],
      [folder('trips', { position: 2 }), folder('japan', { parent_id: 'trips' }), folder('home', { position: 1 })],
      ME,
    )
    expect(t.roots.map((n) => n.id)).toEqual(['home', 'trips', 'first', 'a', 'b'])
    const trips = t.folders.get('trips')!
    expect(trips.children.map((n) => n.id)).toEqual(['japan', 'in-trips'])
    expect(trips.folderCount).toBe(1)
    expect(trips.viewCount).toBe(1)
    expect(t.folders.get('japan')!.depth).toBe(2)
    expect(t.flat.map((f) => f.id)).toEqual(['home', 'trips', 'japan'])
  })

  it('ignores built-in views and puts orphans at the top level', () => {
    const t = buildViewTree([view('inbox', { system: true }), view('lost', { folder_id: 'gone' })], [folder('orphan', { parent_id: 'gone' })], ME)
    expect(t.roots.map((n) => n.id)).toEqual(['orphan', 'lost'])
  })

  it('does not loop on a cycle in stale data', () => {
    const t = buildViewTree([], [folder('a', { parent_id: 'b' }), folder('b', { parent_id: 'a' })], ME)
    expect(t.flat.length).toBeLessThanOrEqual(2)
  })

  it('computes who sees a node: its own shares and every folder above', () => {
    const t = buildViewTree(
      [view('v', { folder_id: 'japan', shared_with: [SAM] }), view('w', { folder_id: 'japan' })],
      [folder('trips', { shared_with: [ALEX] }), folder('japan', { parent_id: 'trips' })],
      ME,
    )
    expect(t.folders.get('japan')!.recipients).toEqual([ALEX])
    expect(t.folders.get('japan')!.sharedVia?.id).toBe('trips')
    expect(t.views.get('v')!.recipients).toEqual([ALEX, SAM])
    expect(t.views.get('w')!.recipients).toEqual([ALEX])
    expect(t.folders.get('trips')!.sharedVia).toBeNull()
  })

  it('shows a shared folder at the recipient\'s placement, read-only below', () => {
    const t = buildViewTree(
      [view('shared-in', { owner_id: OWNER, folder_id: 'family' }), view('mine-in-own', { owner_id: OWNER, folder_id: 'mine' })],
      [folder('mine'), folder('family', { owner_id: OWNER, share_root: true, parent_id: 'mine' }), folder('sub', { owner_id: OWNER, parent_id: 'family' })],
      ME,
    )
    const family = t.folders.get('family')!
    expect(family.mine).toBe(false)
    expect(family.shareRoot).toBe(true)
    expect(family.depth).toBe(2)
    expect(family.recipients).toEqual([])
    expect(t.folders.get('sub')!.shareRoot).toBe(false)
    expect(t.views.get('shared-in')!.movable).toBe(false)
    // A view shared with you and filed in your own folder can be moved.
    expect(t.views.get('mine-in-own')!.movable).toBe(true)
  })

  it('lets an indented shared subtree go deeper than the limit', () => {
    let parent: string | null = null
    const folders: Folder[] = []
    for (let i = 1; i <= MAX_DEPTH; i++) {
      folders.push(folder(`m${i}`, { parent_id: parent }))
      parent = `m${i}`
    }
    folders.push(folder('shared', { owner_id: OWNER, share_root: true, parent_id: parent }))
    const t = buildViewTree([], folders, ME)
    expect(t.folders.get('shared')!.depth).toBe(MAX_DEPTH + 1)
  })
})

describe('moves', () => {
  const folders = [folder('a'), folder('b', { position: 2 }), folder('a1', { parent_id: 'a' }), folder('a11', { parent_id: 'a1' }), folder('a111', { parent_id: 'a11' }), folder('theirs', { owner_id: OWNER, share_root: true, position: 3 })]
  const views = [view('v', { folder_id: 'a' }), view('w', { folder_id: 'b' })]
  const t = buildViewTree(views, folders, ME)

  it('lists the top level and your folders, disabling the impossible ones', () => {
    const targets = moveTargets(t, t.folders.get('a1')!)
    const reason = (id: string | null) => targets.find((x) => (x.folder?.id ?? null) === id)?.disabled
    expect(targets.map((x) => x.folder?.id ?? null)).toEqual([null, 'a', 'a1', 'a11', 'a111', 'b'])
    expect(reason(null)).toBeUndefined()
    expect(reason('a')).toBe('Already here')
    expect(reason('a1')).toMatch(/itself/)
    expect(reason('a11')).toMatch(/itself/)
    expect(reason('b')).toBeUndefined()
  })

  it('disables targets that would take the subtree past the depth limit', () => {
    // a1 has height 3 (a1, a11, a111); b is level 1: 1 + 3 = 4 fits. Under a111 (level 4) nothing fits.
    const t2 = buildViewTree([], [...folders, folder('c', { parent_id: 'b' }), folder('d', { parent_id: 'c' })], ME)
    const targets = moveTargets(t2, t2.folders.get('a1')!)
    expect(targets.find((x) => x.folder?.id === 'b')!.disabled).toBeUndefined()
    expect(targets.find((x) => x.folder?.id === 'c')!.disabled).toBe('Too deep')
    expect(targets.find((x) => x.folder?.id === 'd')!.disabled).toBe('Too deep')
    expect(height(t2.folders.get('a')!)).toBe(4)
  })

  it('never offers a shared folder as a target, and does not limit placing one', () => {
    const targets = moveTargets(t, t.folders.get('theirs')!)
    expect(targets.some((x) => x.folder?.id === 'theirs')).toBe(false)
    expect(targets.find((x) => x.folder?.id === 'a111')!.disabled).toBeUndefined()
  })

  it('appends a mover after what is in the target', () => {
    expect(appendTo(t, t.views.get('v')!, t.folders.get('b')!)).toEqual({ folder_id: 'b', folders: [], views: ['w', 'v'] })
    expect(appendTo(t, t.folders.get('a1')!, null)).toEqual({ folder_id: '', folders: ['a', 'b', 'theirs', 'a1'], views: [] })
  })

  it('reports who gains or loses sight of what you move', () => {
    const s = buildViewTree(
      [view('v', { folder_id: 'p', shared_with: [SAM] })],
      [folder('p', { shared_with: [ALEX] }), folder('open', { shared_with: [SAM, ALEX] }), folder('plain')],
      ME,
    )
    const v = s.views.get('v')!
    expect(shareChange(s, v, s.folders.get('plain')!)).toEqual({ gain: [], lose: [ALEX] })
    expect(shareChange(s, v, null)).toEqual({ gain: [], lose: [ALEX] })
    const w = buildViewTree([view('w', { folder_id: 'plain' })], [folder('plain'), folder('open', { shared_with: [SAM, ALEX] })], ME)
    expect(shareChange(w, w.views.get('w')!, w.folders.get('open')!)).toEqual({ gain: [SAM, ALEX], lose: [] })
  })
})

describe('reorder and optimistic arrangement', () => {
  const folders = [folder('a', { position: 1 }), folder('b', { position: 2 }), folder('c', { position: 3 })]
  const views = [view('v1', { position: 1 }), view('v2', { position: 2 })]
  const t = buildViewTree(views, folders, ME)

  it('reorders siblings of the same kind and lists both kinds of the folder', () => {
    expect(reorder(t, 'c', 'a')).toEqual({ folder_id: '', folders: ['c', 'a', 'b'], views: ['v1', 'v2'] })
    expect(reorder(t, 'v1', 'v2')).toEqual({ folder_id: '', folders: ['a', 'b', 'c'], views: ['v2', 'v1'] })
  })

  it('refuses a drop on another kind, another folder or itself, and read-only folders', () => {
    expect(reorder(t, 'a', 'v1')).toBeNull()
    expect(reorder(t, 'a', 'a')).toBeNull()
    const n = buildViewTree([view('x', { folder_id: 'f', owner_id: OWNER }), view('y', { folder_id: 'f', owner_id: OWNER, position: 2 })], [folder('f', { owner_id: OWNER, share_root: true })], ME)
    expect(reorder(n, 'x', 'y')).toBeNull()
  })

  it('applies an arrangement to the cached lists', () => {
    const r = applyArrangement(views, folders, { folder_id: 'b', folders: ['c'], views: ['v2', 'v1'] })
    expect(r.folders.find((f) => f.id === 'c')).toMatchObject({ parent_id: 'b', position: 1 })
    expect(r.folders.find((f) => f.id === 'a')!.parent_id).toBeNull()
    expect(r.views.map((v) => [v.id, v.folder_id, v.position])).toEqual([['v1', 'b', 2], ['v2', 'b', 1]])
  })
})

describe('helpers', () => {
  const t = buildViewTree([view('v', { folder_id: 'japan' })], [folder('trips'), folder('japan', { parent_id: 'trips' })], ME)
  it('finds ancestors, paths and views below a folder', () => {
    expect(ancestorsOf(t, t.views.get('v')!).map((f) => f.id)).toEqual(['trips', 'japan'])
    expect(pathLabel(t, t.views.get('v')!)).toBe('trips / japan')
    expect(subtreeViews(t.folders.get('trips')!).map((v) => v.id)).toEqual(['v'])
  })
  it('lists the rows under the open folders only', () => {
    expect(visibleRows(t.roots, () => false).map((n) => n.id)).toEqual(['trips'])
    expect(visibleRows(t.roots, (id) => id === 'trips').map((n) => n.id)).toEqual(['trips', 'japan'])
    expect(visibleRows(t.roots, () => true).map((n) => n.id)).toEqual(['trips', 'japan', 'v'])
  })
})
