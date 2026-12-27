import { Store, useSelector } from '@tanstack/react-store'

export type ComposerIntent = 'text' | 'attach' | 'voice'

/** What a new item starts as: the current view's "New items here are" setting. */
export interface NewItemDefaults {
  kind: 'task' | 'note'
  /** Starting text such as "#links"; empty for none. */
  text: string
}

const NO_DEFAULTS: NewItemDefaults = { kind: 'task', text: '' }
let viewDefaults = NO_DEFAULTS

/** setViewDefaults is called by the view on screen. Returns the restore function. */
export function setViewDefaults(d: NewItemDefaults): () => void {
  viewDefaults = d
  return () => {
    if (viewDefaults === d) viewDefaults = NO_DEFAULTS
  }
}

export const currentViewDefaults = (): NewItemDefaults => viewDefaults

/** withViewText puts the view's starting text before captured text, so the item matches the view. */
export const withViewText = (text: string) => (viewDefaults.text ? `${viewDefaults.text} ${text}` : text)

export interface ComposerState {
  open: boolean
  /** Prefilled text, e.g. the palette query ("Capture: …"). Empty keeps the saved draft. */
  text: string
  intent: ComposerIntent
  /** Bumped on every openComposer call, so an open composer can take a new prefill. */
  seq: number
  /** Prefill not yet applied to the editor (see takePrefill). */
  prefill: string | null
  /** The view's defaults when the composer was last opened. */
  defaults: NewItemDefaults
}

/**
 * composerStore drives the one composer mounted in the app shell. Anything
 * can open it: `openComposer()`, `openComposer({ text })` or
 * `openComposer({ intent: 'voice' })`. The draft itself (text, uploads)
 * lives in state.ts and survives closing.
 */
export const composerStore = new Store<ComposerState>({ open: false, text: '', intent: 'text', seq: 0, prefill: null, defaults: NO_DEFAULTS })

export function openComposer(opts: { text?: string; intent?: ComposerIntent } = {}) {
  composerStore.setState((s) => ({ open: true, text: opts.text ?? '', intent: opts.intent ?? 'text', seq: s.seq + 1, prefill: opts.text || null, defaults: viewDefaults }))
}

/**
 * takePrefill hands the pending prefill to the editor once. The editor applies
 * it as an edit, so ⌘Z brings back the draft it replaced.
 */
export function takePrefill(): string | null {
  const p = composerStore.state.prefill
  if (p !== null) composerStore.setState((s) => ({ ...s, prefill: null }))
  return p
}

export function closeComposer() {
  composerStore.setState((s) => ({ ...s, open: false }))
}

export function useComposer<T>(select: (s: ComposerState) => T): T {
  return useSelector(composerStore, select)
}

/** What "Open" in the created toast needs to know about the item. */
export interface CreatedItem {
  id: string
  title: string
  due_at?: string | null
  start_at?: string | null
  kind?: 'task' | 'note'
}

export type Navigate = (to: string, search?: Record<string, string>, keepSearch?: boolean) => void
export type ItemOpener = (item: CreatedItem, navigate: Navigate) => void

/**
 * defaultItemOpener opens the item's inspector (`?item=itm_…`) on the smart
 * view it shows up in: Today when it is due or starts before tomorrow,
 * Upcoming when later, else Anytime. A note is not in Anytime, and is in
 * Today only on its own day: otherwise it opens over the current page, or in
 * Search when this page has no item panel.
 */
/** Pages that show the item panel. */
const PANEL_PATH = /^\/(inbox|today|upcoming|anytime|trash|mcp|search|(views|folders)\/[^/]+)\/?$/

export const defaultItemOpener: ItemOpener = (item, navigate) => {
  const at = item.due_at ?? item.start_at
  const tomorrow = new Date()
  tomorrow.setHours(24, 0, 0, 0)
  if (item.kind === 'note') {
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    if (!at || new Date(at) < today) {
      const here = window.location.pathname
      // Keep the current page's own parameters (the Search query).
      if (PANEL_PATH.test(here)) navigate(here, { item: item.id }, true)
      else navigate('/search', { item: item.id })
      return
    }
  }
  const path = !at ? '/anytime' : new Date(at) < tomorrow ? '/today' : '/upcoming'
  navigate(path, { item: item.id })
}

let opener: ItemOpener = defaultItemOpener

/**
 * setItemOpener lets the items feature open a created item properly (the
 * inspector) from the composer's "Open" toast. Returns the restore function.
 */
export function setItemOpener(fn: ItemOpener): () => void {
  const prev = opener
  opener = fn
  return () => {
    if (opener === fn) opener = prev
  }
}

export function openItem(item: CreatedItem, navigate: Navigate) {
  opener(item, navigate)
}
