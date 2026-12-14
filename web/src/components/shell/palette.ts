import type { LucideIcon } from 'lucide-react'
import { Bot, FolderPlus, Keyboard, LogOut, PanelLeft, Plus, SlidersHorizontal, Webhook } from 'lucide-react'
import * as React from 'react'
import { Store, useSelector } from '@tanstack/react-store'
import type { Permission, SessionInfo } from '@/lib/session'
import { can } from '@/lib/session'
import type { LayoutMode } from '@/lib/platform'
import { resolveIcon } from '@/lib/icons'
import { resolveStyledIcon } from '@/lib/styled-icon'
import type { NavViews } from '@/features/views/useViews'
import { openNewFolder } from '@/features/views/folder-dialogs'
import { pathLabel, type ViewTree } from '@/features/views/tree'
import { openComposer } from '@/features/composer/composer-store'
import { openNewView } from '@/features/views/new-view'
import { searchItemEntries } from '@/features/search/palette-items'
import { requestNewBot } from '@/features/people/new-bot-store'
import { pulsePaletteEntries } from '@/features/pulse/palette'
import { toggleSidebar } from '@/lib/ui-store'
import { openShortcutsHelp } from '@/lib/shortcuts'
import { automationsNav, settingsNav, systemNav } from './nav'

/**
 * Command palette entries.
 *
 * Entries come from providers. The shell registers navigation (the shared nav
 * definition plus smart and custom views) and core actions; features add their
 * own with registerPaletteEntries, at module load or from a component:
 *
 *   registerPaletteEntries('items', ({ session }) => [
 *     { id: 'items.new-reminder', group: 'Actions', label: 'New reminder', icon: Bell,
 *       perform: (ctx) => openComposer({ text: 'Remind me ' }) },
 *   ])
 *
 * `perform` receives the palette context (navigate, signOut, query, …); the
 * palette closes itself after it runs.
 */

export interface PaletteContext {
  navigate: (to: string) => void
  signOut: () => void
  /** Current text in the palette input. */
  query: string
}

export interface PaletteEntry {
  /** Unique and stable; also the cmdk value. */
  id: string
  label: string
  /** Heading the entry is grouped under: 'Navigation', 'Views', 'Actions' or a feature's own. */
  group: string
  icon: LucideIcon
  description?: string
  keywords?: string[]
  /** Shortcut shown on the right, e.g. "c" or "g i". */
  shortcut?: string
  perm?: Permission
  perform: (ctx: PaletteContext) => void
}

export interface PaletteEnv {
  session: SessionInfo | undefined
  views: NavViews
  /** Your folders and views as a tree (folders in the palette, a view's path as its description). */
  tree?: ViewTree
  /** Current shell layout, so providers can hide entries that do nothing there. */
  layout: LayoutMode
}

export type PaletteProvider = (env: PaletteEnv) => PaletteEntry[]

/** Group order in the palette; unknown groups follow in registration order. */
export const GROUP_ORDER = ['Actions', 'Views', 'Navigation', 'Settings', 'Account']

const providers = new Store<Map<string, PaletteProvider>>(new Map())

/** registerPaletteEntries adds (or replaces) a provider under `id` and returns its removal. */
export function registerPaletteEntries(id: string, provider: PaletteProvider | PaletteEntry[]): () => void {
  const fn: PaletteProvider = typeof provider === 'function' ? provider : () => provider
  providers.setState((m) => new Map(m).set(id, fn))
  return () =>
    providers.setState((m) => {
      if (m.get(id) !== fn) return m
      const next = new Map(m)
      next.delete(id)
      return next
    })
}

/** collectPaletteEntries runs every provider and drops entries the session may not use. */
export function collectPaletteEntries(env: PaletteEnv, map: Map<string, PaletteProvider> = providers.state): PaletteEntry[] {
  const out: PaletteEntry[] = []
  const seen = new Set<string>()
  for (const p of map.values()) {
    for (const e of p(env)) {
      if (seen.has(e.id) || (e.perm && !can(env.session, e.perm))) continue
      seen.add(e.id)
      out.push(e)
    }
  }
  return out
}

// ---- Async providers (entries that depend on what is typed) --------------------

/**
 * An async provider answers the palette's text, e.g. matching items from the
 * server. It runs after a short pause once the query is at least `minChars`
 * long, and its request is aborted when the text changes again. Entries come
 * back like any other (own `group`, `perform`).
 */
export type PaletteAsyncProvider = (query: string, signal: AbortSignal, env: PaletteEnv) => Promise<PaletteEntry[]>

interface AsyncRegistration {
  provider: PaletteAsyncProvider
  minChars: number
}

const asyncProviders = new Store<Map<string, AsyncRegistration>>(new Map())

/** registerAsyncPaletteEntries adds (or replaces) an async provider under `id` and returns its removal. */
export function registerAsyncPaletteEntries(id: string, provider: PaletteAsyncProvider, opts: { minChars?: number } = {}): () => void {
  const reg: AsyncRegistration = { provider, minChars: opts.minChars ?? 2 }
  asyncProviders.setState((m) => new Map(m).set(id, reg))
  return () =>
    asyncProviders.setState((m) => {
      if (m.get(id) !== reg) return m
      const next = new Map(m)
      next.delete(id)
      return next
    })
}

/** collectAsyncPaletteEntries runs the providers whose minimum length the query reaches; a failing provider adds nothing. */
export async function collectAsyncPaletteEntries(query: string, env: PaletteEnv, signal: AbortSignal, map: Map<string, AsyncRegistration> = asyncProviders.state): Promise<PaletteEntry[]> {
  const q = query.trim()
  const runs = [...map.values()].filter((r) => q.length >= r.minChars).map((r) => r.provider(q, signal, env).catch(() => [] as PaletteEntry[]))
  const seen = new Set<string>()
  const out: PaletteEntry[] = []
  for (const e of (await Promise.all(runs)).flat()) {
    if (seen.has(e.id) || (e.perm && !can(env.session, e.perm))) continue
    seen.add(e.id)
    out.push(e)
  }
  return out
}

/** useAsyncPaletteEntries returns the async entries for the typed text (debounced); empty while the palette is closed. */
export function useAsyncPaletteEntries(query: string, env: PaletteEnv, enabled: boolean, debounceMs = 200): PaletteEntry[] {
  const registered = useSelector(asyncProviders)
  const [result, setResult] = React.useState<{ query: string; entries: PaletteEntry[] }>({ query: '', entries: [] })
  const envRef = React.useRef(env)
  React.useEffect(() => {
    envRef.current = env
  })
  const q = query.trim()
  React.useEffect(() => {
    if (!enabled || registered.size === 0) return
    const ctl = new AbortController()
    const t = setTimeout(() => {
      void collectAsyncPaletteEntries(q, envRef.current, ctl.signal, registered).then((entries) => {
        if (!ctl.signal.aborted) setResult({ query: q, entries })
      })
    }, debounceMs)
    return () => {
      clearTimeout(t)
      ctl.abort()
    }
  }, [q, enabled, registered, debounceMs])
  // Stale answers (for text that has since changed) are dropped by the palette's own filter; none are shown for a different query.
  return enabled && result.query === q ? result.entries : []
}

export function usePaletteProviders() {
  return useSelector(providers)
}

/** groupEntries orders entries into headed groups. */
export function groupEntries(entries: PaletteEntry[]): [string, PaletteEntry[]][] {
  const groups = new Map<string, PaletteEntry[]>()
  for (const e of entries) groups.set(e.group, [...(groups.get(e.group) ?? []), e])
  const rank = (g: string) => {
    const i = GROUP_ORDER.indexOf(g)
    return i === -1 ? GROUP_ORDER.length : i
  }
  return [...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0]))
}

// ---- Palette open state ------------------------------------------------------

export const paletteStore = new Store({ open: false })
export const openPalette = () => paletteStore.setState(() => ({ open: true }))
export const closePalette = () => paletteStore.setState(() => ({ open: false }))
export const togglePalette = () => paletteStore.setState((s) => ({ open: !s.open }))
export const usePaletteOpen = () => useSelector(paletteStore, (s) => s.open)

// ---- Built-in providers ------------------------------------------------------

registerAsyncPaletteEntries('core.items', (query, signal) => searchItemEntries(query, signal))

registerPaletteEntries('core.folders', ({ tree }) =>
  (tree?.flat ?? []).map(
    (f): PaletteEntry => ({
      id: `folder.${f.id}`,
      group: 'Views',
      label: `Open folder ${f.folder.name}`,
      icon: resolveStyledIcon(f.folder.icon || 'folder', f.folder.icon_style),
      description: pathLabel(tree!, f) || undefined,
      keywords: ['folder', f.folder.name],
      perform: (ctx) => ctx.navigate(`/folders/${encodeURIComponent(f.id)}`),
    }),
  ),
)

registerPaletteEntries('core.views', ({ views, tree }) => [
  ...views.smart.map(
    (v): PaletteEntry => ({
      id: `view.${v.slug}`,
      group: 'Views',
      label: v.name,
      icon: resolveIcon(v.icon),
      shortcut: v.shortcut,
      keywords: ['view', 'smart'],
      perform: (ctx) => ctx.navigate(v.path),
    }),
  ),
  ...views.custom.map(
    (v): PaletteEntry => ({
      id: `view.custom.${v.slug}`,
      group: 'Views',
      label: v.name,
      icon: resolveStyledIcon(v.icon, v.icon_style),
      description: tree?.views.get(v.id) ? pathLabel(tree, tree.views.get(v.id)!) || undefined : undefined,
      keywords: ['view', v.slug],
      perform: (ctx) => ctx.navigate(`/views/${encodeURIComponent(v.slug)}`),
    }),
  ),
])

registerPaletteEntries('core.navigation', () => [
  ...[...automationsNav.items, ...systemNav.items].map(
    (n): PaletteEntry => ({
      id: `nav.${n.id}`,
      group: 'Navigation',
      label: n.label,
      icon: n.icon,
      perm: n.perm,
      keywords: n.keywords,
      shortcut: n.shortcut,
      perform: (ctx) => ctx.navigate(n.to),
    }),
  ),
  ...settingsNav.items.map(
    (n): PaletteEntry => ({
      id: `settings.${n.id}`,
      group: 'Settings',
      label: n.paletteLabel ?? n.label,
      description: n.description,
      icon: n.icon,
      perm: n.perm,
      keywords: ['settings', ...(n.keywords ?? [])],
      perform: (ctx) => ctx.navigate(n.to),
    }),
  ),
])

registerPaletteEntries('core.actions', ({ layout }) => [
  { id: 'action.new-item', group: 'Actions', label: 'New item', icon: Plus, shortcut: 'c', keywords: ['capture', 'create', 'add', 'task', 'note'], perform: () => openComposer() },
  { id: 'action.new-folder', group: 'Actions', label: 'New folder', icon: FolderPlus, keywords: ['create', 'group', 'organise'], perform: () => openNewFolder() },
  { id: 'action.new-view', group: 'Actions', label: 'New view', icon: SlidersHorizontal, keywords: ['create', 'filter', 'board'], perform: () => openNewView() },
  ...(layout === 'desktop'
    ? [{ id: 'action.toggle-sidebar', group: 'Actions', label: 'Toggle sidebar', icon: PanelLeft, shortcut: '[', keywords: ['collapse', 'expand', 'rail'], perform: () => toggleSidebar() }]
    : []),
  // Phones have no keyboard to show shortcuts for.
  ...(layout === 'mobile'
    ? []
    : [{ id: 'action.shortcuts', group: 'Actions', label: 'Keyboard shortcuts', icon: Keyboard, shortcut: '?', keywords: ['help', 'keys', 'hotkeys'], perform: () => openShortcutsHelp() }]),
  { id: 'action.sign-out', group: 'Account', label: 'Sign out', icon: LogOut, keywords: ['log out', 'logout', 'exit'], perform: (ctx) => ctx.signOut() },
])

// "People & bots" is already a navigation entry (nav.people, from the shared nav definition).
registerPaletteEntries('people', () => [
  {
    id: 'action.new-bot',
    group: 'Actions',
    label: 'New bot',
    icon: Bot,
    perm: 'automations.manage',
    keywords: ['webhook', 'persona', 'mention', 'create', 'add'],
    perform: (ctx) => {
      requestNewBot()
      ctx.navigate('/people')
    },
  },
  { id: 'people.deliveries', group: 'Navigation', label: 'Webhook deliveries', icon: Webhook, perm: 'automations.manage', keywords: ['webhooks', 'log', 'retries', 'dead letters'], perform: (ctx) => ctx.navigate('/webhooks') },
])

registerPaletteEntries('pulse', pulsePaletteEntries)
