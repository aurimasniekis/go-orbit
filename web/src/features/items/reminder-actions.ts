import * as React from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { announce } from '@/lib/announce'
import { ApiError, errorMessage } from '@/lib/api/client'
import { qk } from '@/lib/api/queries'
import type { Item } from '@/lib/api/types'
import { findCachedItem, patchItemInCaches } from './cache'
import { invalidateAfterWrite } from './mutations'
import {
  createReminder,
  deleteReminder,
  getNotificationPrefs,
  isTempReminder,
  optimisticReminder,
  snoozeItemReminder,
  snoozeReminder,
  snoozedCopy,
  type Reminder,
  type ReminderInput,
  type SnoozeBody,
} from './reminders'

/**
 * Reminder writes with optimistic updates. Reminders ride on the item
 * (`item.reminders`), so every change is applied to each cached copy of the
 * item at once, sent, replaced by the server's copy, and on failure undone
 * for that reminder only (other edits to the item are left alone). Reminder
 * writes do not change the item's revision, so they never conflict with the
 * inspector's autosave.
 */

export interface ReminderActions {
  /** Adds a reminder; resolves to the saved one, or undefined when it failed. */
  add: (item: Item, input: ReminderInput) => Promise<Reminder | undefined>
  remove: (item: Item, r: Reminder) => Promise<void>
  /** Snoozes one reminder to `until` (`body` is what is sent). */
  snooze: (item: Item, r: Reminder, until: Date, body: SnoozeBody) => Promise<void>
  /** Snoozes the item's latest fired reminder, or adds a one-off one when none fired. */
  snoozeItem: (item: Item, until: Date, body: SnoozeBody) => Promise<void>
}

export const notificationPrefsKey = ['notifications', 'preferences'] as const

function reportFailure(qc: QueryClient, itemId: string, e: unknown) {
  if (e instanceof ApiError && e.status === 412) {
    announce('This reminder changed elsewhere. Showing the latest version.', 'info')
  } else if (e instanceof ApiError && e.status === 404) {
    announce('That reminder no longer exists.', 'info')
  } else {
    announce(errorMessage(e), 'error')
  }
  void qc.invalidateQueries({ queryKey: qk.item(itemId) })
}

export function createReminderActions(qc: QueryClient): ReminderActions {
  const setReminders = (itemId: string, fn: (list: Reminder[]) => Reminder[]) => patchItemInCaches(qc, itemId, (it) => ({ ...it, reminders: fn(it.reminders ?? []) }))
  const replace = (id: string, next: Reminder) => (list: Reminder[]) => list.map((x) => (x.id === id ? next : x))
  const latest = (item: Item) => findCachedItem(qc, item.id) ?? item

  async function settle(itemId: string) {
    invalidateAfterWrite(qc)
    await qc.invalidateQueries({ queryKey: qk.item(itemId) })
  }

  async function add(item: Item, input: ReminderInput) {
    await qc.cancelQueries({ queryKey: qk.items })
    const temp = optimisticReminder(latest(item), input)
    setReminders(item.id, (l) => [...l, temp])
    try {
      const saved = await createReminder(item.id, input)
      setReminders(item.id, replace(temp.id, saved))
      announce('Reminder added')
      return saved
    } catch (e) {
      setReminders(item.id, (l) => l.filter((x) => x.id !== temp.id))
      reportFailure(qc, item.id, e)
      return undefined
    } finally {
      void settle(item.id)
    }
  }

  async function remove(item: Item, r: Reminder) {
    if (isTempReminder(r)) return
    await qc.cancelQueries({ queryKey: qk.items })
    const index = (latest(item).reminders ?? []).findIndex((x) => x.id === r.id)
    setReminders(item.id, (l) => l.filter((x) => x.id !== r.id))
    try {
      await deleteReminder(r)
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) {
        setReminders(item.id, (l) => (l.some((x) => x.id === r.id) ? l : [...l.slice(0, Math.max(0, index)), r, ...l.slice(Math.max(0, index))]))
        reportFailure(qc, item.id, e)
      }
    } finally {
      void settle(item.id)
    }
  }

  async function snooze(item: Item, r: Reminder, until: Date, body: SnoozeBody) {
    if (isTempReminder(r)) return
    await qc.cancelQueries({ queryKey: qk.items })
    setReminders(item.id, replace(r.id, snoozedCopy(r, until)))
    try {
      const saved = await snoozeReminder(r, body)
      setReminders(item.id, replace(r.id, saved))
    } catch (e) {
      setReminders(item.id, replace(r.id, r))
      reportFailure(qc, item.id, e)
    } finally {
      void settle(item.id)
    }
  }

  async function snoozeItem(item: Item, until: Date, body: SnoozeBody) {
    await qc.cancelQueries({ queryKey: qk.items })
    const fired = [...(latest(item).reminders ?? [])].filter((x) => x.state === 'fired').sort((a, b) => (b.fired_at ?? '').localeCompare(a.fired_at ?? ''))[0]
    const temp = fired ? snoozedCopy(fired, until) : optimisticReminder(latest(item), { at: until.toISOString(), channels: [] })
    setReminders(item.id, (l) => (fired ? l.map((x) => (x.id === fired.id ? temp : x)) : [...l, temp]))
    try {
      const saved = await snoozeItemReminder(item.id, body)
      setReminders(item.id, (l) => {
        const rest = fired ? l : l.filter((x) => x.id !== temp.id)
        return rest.some((x) => x.id === saved.id) ? rest.map((x) => (x.id === saved.id ? saved : x)) : [...rest, saved]
      })
      announce('Snoozed')
    } catch (e) {
      setReminders(item.id, (l) => (fired ? l.map((x) => (x.id === fired.id ? fired : x)) : l.filter((x) => x.id !== temp.id)))
      reportFailure(qc, item.id, e)
    } finally {
      void settle(item.id)
    }
  }

  return { add, remove, snooze, snoozeItem }
}

/** useReminderActions returns the shared reminder actions for the current query client. */
export function useReminderActions(): ReminderActions {
  const qc = useQueryClient()
  return React.useMemo(() => createReminderActions(qc), [qc])
}

/** useNotificationPrefs loads the notification channels once; failures just mean "all channels". */
export function useNotificationPrefs() {
  return useQuery({ queryKey: notificationPrefsKey, queryFn: ({ signal }) => getNotificationPrefs(signal), staleTime: 60_000, retry: false })
}
