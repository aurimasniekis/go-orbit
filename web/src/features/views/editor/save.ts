import { ApiError } from '@/lib/api/client'
import { compactIconStyle } from '@/lib/icon-style'
import type { LabelKey, View, ViewInput } from '@/lib/api/types'
import { createLabelKey, toInput, uniqueSlug } from '../view-api'
import type { ViewDraft } from './editor-store'
import { missingLabelKeys, type TemplateLabelKey } from './templates'

/** draftInput is the PUT/POST body for a draft: the edited view's other fields are kept as they are. */
export function draftInput(draft: ViewDraft, base: View | null, all: View[]): ViewInput {
  const fields = {
    name: draft.name.trim(),
    icon: draft.icon,
    icon_style: compactIconStyle(draft.icon_style),
    description: draft.description.trim(),
    filter: draft.filter.trim(),
    layout: draft.layout,
    group_by: draft.group_by,
    sort: draft.sort,
    visible_fields: draft.visible_fields,
    options: draft.options,
  }
  if (base) return { ...toInput(base), ...fields }
  const custom = all.filter((v) => !v.system)
  return {
    ...fields,
    slug: uniqueSlug(fields.name, all.map((v) => v.slug)),
    position: custom.reduce((m, v) => Math.max(m, v.position), 0) + 1,
    shared_with: [],
  }
}

/**
 * ensureLabelKeys creates the label keys a template needs that do not exist
 * yet. A key created meanwhile (409) is fine; existing keys are never changed.
 * Returns the keys it created.
 */
export async function ensureLabelKeys(needed: TemplateLabelKey[], existing: Map<string, LabelKey>): Promise<string[]> {
  const created: string[] = []
  for (const k of missingLabelKeys(needed, existing)) {
    try {
      await createLabelKey({ key: k.key, name: k.name, type: k.type, icon: k.icon, values: k.values ?? [] })
      created.push(k.key)
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 409)) throw e
    }
  }
  return created
}

/** filterErrorOf reads the position of a 422 invalid_filter error. */
export function filterErrorOf(e: unknown): { message: string; position?: number } | null {
  if (!(e instanceof ApiError) || e.code !== 'invalid_filter') return null
  const pos = (e.details as { position?: unknown } | undefined)?.position
  return { message: e.message, position: typeof pos === 'number' ? pos : undefined }
}
