import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { announce } from '@/lib/announce'
import { ApiError, errorMessage } from '@/lib/api/client'
import { qk } from '@/lib/api/queries'
import type { LabelKey } from '@/lib/api/types'
import { createLabelKey, deleteLabelKey, labelKeysWithValuesQuery, updateLabelKey, type LabelKeyInput } from './api'
import { optimisticKey } from './model'

/** The caches that hold the label key list (the plain one and the one with values in use). */
const lists = [qk.labelKeys, labelKeysWithValuesQuery.queryKey] as const

type Snapshot = [readonly unknown[], LabelKey[] | undefined][]

function snapshot(qc: QueryClient): Snapshot {
  return lists.map((k) => [k, qc.getQueryData<LabelKey[]>(k)])
}

function restore(qc: QueryClient, s: Snapshot) {
  for (const [k, v] of s) qc.setQueryData(k, v)
}

function edit(qc: QueryClient, fn: (list: LabelKey[]) => LabelKey[]) {
  for (const k of lists) qc.setQueryData<LabelKey[]>(k, (old) => (old ? fn(old) : old))
}

const byPosition = (a: LabelKey, b: LabelKey) => a.position - b.position || a.key.localeCompare(b.key)

/** put replaces (or adds) a key in a list, keeping the server's values in use when the answer has none. */
function put(list: LabelKey[], k: LabelKey, match: (x: LabelKey) => boolean): LabelKey[] {
  const i = list.findIndex(match)
  if (i < 0) return [...list, k].sort(byPosition)
  const next = [...list]
  next[i] = { ...k, known_values: k.known_values ?? list[i]!.known_values }
  return next.sort(byPosition)
}

/** A 412 means someone saved this field first: say so and show theirs. */
function conflictMessage(e: unknown, name: string): string {
  return e instanceof ApiError && e.status === 412 ? `${name} was changed elsewhere meanwhile. The latest version is shown; make your change again.` : errorMessage(e)
}

export type SaveResult = { ok: true; key: LabelKey } | { ok: false; error: unknown }

export interface LabelKeyWriter {
  create(input: LabelKeyInput): Promise<SaveResult>
  update(k: LabelKey, input: LabelKeyInput): Promise<SaveResult>
  remove(k: LabelKey): Promise<boolean>
}

/**
 * createLabelKeyWriter saves label keys optimistically: every list shows the
 * change at once, the server's answer replaces it, and a failure puts the
 * list back as it was, says why, and refetches (a 412 conflict shows the
 * other save). Failures are announced; create and update also return the
 * error so a form can show it next to the field.
 */
export function createLabelKeyWriter(qc: QueryClient): LabelKeyWriter {
  const settle = () => {
    void qc.invalidateQueries({ queryKey: qk.labelKeys })
    // Item chips and group headers read names and colours from these lists; facets follow.
  }
  return {
    async create(input) {
      const snap = snapshot(qc)
      const temp = optimisticKey(undefined, input, new Date().toISOString())
      edit(qc, (l) => put(l, temp, (x) => x.key === temp.key))
      try {
        const k = await createLabelKey(input)
        edit(qc, (l) => put(l, k, (x) => x.key === k.key))
        announce(`${k.name} added.`, 'success')
        settle()
        return { ok: true, key: k }
      } catch (e) {
        restore(qc, snap)
        announce(errorMessage(e), 'error')
        return { ok: false, error: e }
      }
    },
    async update(base, input) {
      const snap = snapshot(qc)
      edit(qc, (l) => put(l, optimisticKey(base, input, new Date().toISOString()), (x) => x.id === base.id))
      try {
        const k = await updateLabelKey(base, input)
        edit(qc, (l) => put(l, k, (x) => x.id === k.id))
        settle()
        return { ok: true, key: k }
      } catch (e) {
        restore(qc, snap)
        announce(conflictMessage(e, base.name), 'error')
        settle()
        return { ok: false, error: e }
      }
    },
    async remove(base) {
      const snap = snapshot(qc)
      edit(qc, (l) => l.filter((x) => x.id !== base.id))
      try {
        await deleteLabelKey(base)
        announce(`${base.name} removed. Labels on items stay as plain text.`, 'success')
        settle()
        return true
      } catch (e) {
        restore(qc, snap)
        announce(conflictMessage(e, base.name), 'error')
        settle()
        return false
      }
    },
  }
}

export function useLabelKeyWriter(): LabelKeyWriter {
  const qc = useQueryClient()
  return createLabelKeyWriter(qc)
}
