import { etagFor } from '@/features/items/api'
import { api } from '@/lib/api/client'
import type { LabelKey } from '@/lib/api/types'
import type { components } from '@/lib/api/schema.gen'

/**
 * Label key operations (docs/contracts/core-api.md "Label key"). Keys are the
 * household's custom fields; `key` is fixed once created; update and delete
 * carry the revision as If-Match.
 */

export type LabelKeyInput = components['schemas']['LabelKeyInput']

export { labelKeysQuery as labelKeysWithValuesQuery } from '@/features/composer/api'

export function createLabelKey(input: LabelKeyInput): Promise<LabelKey> {
  return api<LabelKey>('/label-keys', { method: 'POST', body: input })
}

export function updateLabelKey(k: Pick<LabelKey, 'key' | 'revision'>, input: LabelKeyInput): Promise<LabelKey> {
  return api<LabelKey>(`/label-keys/${encodeURIComponent(k.key)}`, { method: 'PUT', body: input, ifMatch: etagFor(k.revision) })
}

export function deleteLabelKey(k: Pick<LabelKey, 'key' | 'revision'>): Promise<void> {
  return api<void>(`/label-keys/${encodeURIComponent(k.key)}`, { method: 'DELETE', ifMatch: etagFor(k.revision) })
}
