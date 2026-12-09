import * as React from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Store, useSelector } from '@tanstack/react-store'
import { announce } from '@/lib/announce'
import { errorMessage } from '@/lib/api/client'
import { qk } from '@/lib/api/queries'
import type { View, ViewLayout } from '@/lib/api/types'
import { useSession } from '@/lib/session'
import { mergeOptions, type OptionsPatch } from './options'
import { resetViewPreferences } from './view-api'
import { useViewWriter } from './view-mutations'

/**
 * Where quick view changes (layout switch, table columns, board options) are
 * kept:
 *  - your own custom views and the built-in views: on the server. On a
 *    built-in view, layout, group_by, sort, fields and options are saved for
 *    you only (core-api.md "View": `personalized`), and "Reset to default"
 *    drops them (reset-view-preferences);
 *  - a custom view someone shared with you: on this device (only its owner
 *    can change it on the server).
 * Earlier versions kept built-in view changes on the device too; the first
 * time such a view loads, that value moves to the server once and is removed.
 * The Edit View drawer saves to the server explicitly and clears these.
 */

const KEY = 'orbit.view-prefs.v1'

export interface ViewPref {
  layout?: ViewLayout
  options?: Record<string, unknown>
}

function read(): Record<string, ViewPref> {
  try {
    const raw = localStorage.getItem(KEY)
    const v = raw ? (JSON.parse(raw) as unknown) : {}
    return v && typeof v === 'object' ? (v as Record<string, ViewPref>) : {}
  } catch {
    return {}
  }
}

export const viewPrefs = new Store<Record<string, ViewPref>>(typeof localStorage === 'undefined' ? {} : read())

export function setViewPref(key: string, fn: (p: ViewPref) => ViewPref | undefined) {
  viewPrefs.setState((all) => {
    const next = { ...all }
    const v = fn(all[key] ?? {})
    if (v && (v.layout || (v.options && Object.keys(v.options).length))) next[key] = v
    else delete next[key]
    try {
      localStorage.setItem(KEY, JSON.stringify(next))
    } catch {
      // Storage unavailable: the preference lasts for this visit.
    }
    return next
  })
}

export function prefKey(userId: string | undefined, viewKey: string): string {
  return `${userId ?? 'anon'}:${viewKey}`
}

export interface ViewSettings {
  /** The view with this device's preferences applied (undefined while /views is unavailable). */
  view: View | undefined
  layout: ViewLayout
  options: Record<string, unknown>
  /** Quick changes go to the server (own custom views, and your own presentation of built-in views) rather than this device. */
  savesToServer: boolean
  setLayout: (layout: ViewLayout) => void
  setOptions: (patch: OptionsPatch) => void
  /** Drop this device's preferences (after the drawer saved the view). */
  clearLocal: () => void
  /** A built-in view you changed for yourself: resetToDefault brings back the shared layout. */
  personalized: boolean
  resetToDefault: () => Promise<void>
}

/** Device preferences of built-in views already moved to the server in this tab (keys of viewPrefs). */
const migrated = new Set<string>()

/** legacyPref finds a built-in view's device preference (stored under its id, or its slug before the views list loaded). */
export function legacyPref(all: Record<string, ViewPref>, me: string | undefined, view: Pick<View, 'id' | 'slug'>): { keys: string[]; pref: ViewPref | undefined } {
  const keys = [prefKey(me, view.id), prefKey(me, view.slug)].filter((k) => all[k])
  const pref = keys.reduce<ViewPref | undefined>((acc, k) => {
    const p = all[k]!
    return { layout: acc?.layout ?? p.layout, options: acc?.options || p.options ? mergeOptions(p.options, (acc?.options ?? {}) as OptionsPatch) : undefined }
  }, undefined)
  return { keys, pref }
}

/** useResetViewPreferences returns "Reset to default" for a built-in view (reset-view-preferences). */
export function useResetViewPreferences(): (view: Pick<View, 'id' | 'name'>) => Promise<View | undefined> {
  const qc = useQueryClient()
  const writer = useViewWriter()
  return React.useCallback(
    async (view) => {
      try {
        const v = await resetViewPreferences(view.id)
        writer.store(v)
        void qc.invalidateQueries({ queryKey: qk.views })
        void qc.invalidateQueries({ queryKey: qk.itemLists })
        announce(`${view.name} is back to its default layout.`, 'success')
        return v
      } catch (e) {
        announce(errorMessage(e), 'error')
        return undefined
      }
    },
    [qc, writer],
  )
}

/** useViewSettings resolves a view's effective layout and options and how quick changes are kept. */
export function useViewSettings(view: View | undefined, viewKey: string): ViewSettings {
  const { data: session } = useSession()
  const me = session?.user?.id
  const key = prefKey(me, view?.id ?? viewKey)
  const pref = useSelector(viewPrefs, (s) => s[key])
  const writer = useViewWriter()
  const reset = useResetViewPreferences()
  const savesToServer = !!view && !!me && (view.system || view.owner_id === me)

  // Move a built-in view's old device preference to the server, once.
  React.useEffect(() => {
    if (!view?.system || !me) return
    const { keys, pref } = legacyPref(viewPrefs.state, me, view)
    if (!keys.length) return
    const todo = keys.filter((k) => !migrated.has(k))
    if (!todo.length) return
    for (const k of todo) migrated.add(k)
    // The server copy wins when this user already personalised the view elsewhere.
    if (!view.personalized && pref && (pref.layout || pref.options)) {
      void writer.patch(view.id, (i) => ({ ...i, layout: pref.layout ?? i.layout, options: pref.options ? mergeOptions(i.options, pref.options as OptionsPatch) : i.options }))
    }
    for (const k of keys) setViewPref(k, () => undefined)
  }, [view, me, writer])

  const layout = (pref?.layout ?? view?.layout ?? 'list') as ViewLayout
  const options = React.useMemo(() => (pref?.options ? mergeOptions(view?.options, pref.options as OptionsPatch) : (view?.options ?? {})), [pref?.options, view?.options])
  const effective = React.useMemo(() => (view ? { ...view, layout, options } : undefined), [view, layout, options])

  const setLayout = React.useCallback(
    (l: ViewLayout) => {
      if (savesToServer && view) void writer.patch(view.id, (i) => ({ ...i, layout: l }))
      else setViewPref(key, (p) => ({ ...p, layout: l }))
    },
    [savesToServer, view, writer, key],
  )
  const setOptions = React.useCallback(
    (patch: OptionsPatch) => {
      if (savesToServer && view) void writer.patch(view.id, (i) => ({ ...i, options: mergeOptions(i.options, patch) }))
      else setViewPref(key, (p) => ({ ...p, options: mergeOptions(p.options, patch) }))
    },
    [savesToServer, view, writer, key],
  )
  const clearLocal = React.useCallback(() => setViewPref(key, () => undefined), [key])
  const resetToDefault = React.useCallback(async () => {
    if (view?.system) await reset(view)
  }, [view, reset])
  return { view: effective, layout, options, savesToServer, setLayout, setOptions, clearLocal, personalized: !!view?.system && !!view.personalized, resetToDefault }
}
