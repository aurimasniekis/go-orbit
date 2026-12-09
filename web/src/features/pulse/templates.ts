import type { RuleInput } from './api'
import { draftFromRule, type RuleDraft } from './draft'

/**
 * Starter rules, taken from the worked examples in docs/contracts/pulse.md,
 * each with a sample event so the dry run has something to try at once.
 */
export interface RuleTemplate {
  id: 'review' | 'delivered'
  title: string
  description: string
  rule: RuleInput
  sample: string
}

const json = (v: unknown) => JSON.stringify(v, null, 2)

export const TEMPLATES: RuleTemplate[] = [
  {
    id: 'review',
    title: 'GitHub review requested',
    description: 'A review request becomes an Inbox item, due a day later.',
    rule: {
      name: 'Review requests',
      subject: 'evt.github.pr.>',
      action: 'create_item',
      when: 'type == "github.pr.review_requested.v1" && payload.requested_reviewer == "me"',
      fields: {
        title: '"Review: " + payload.pull_request.title',
        body: 'payload.pull_request.html_url',
        labels: '{"source": "github", "repo": slug(payload.repository), "url": payload.pull_request.html_url}',
        tags: '["review"]',
        due_at: 'time + duration("24h")',
      },
    },
    sample: json({
      subject: 'evt.github.pr.review_requested',
      id: 'gh-7-review',
      type: 'github.pr.review_requested.v1',
      source: 'github-bridge',
      time: '2026-11-15T09:00:00Z',
      payload: { requested_reviewer: 'me', repository: 'Owner/Repo', pull_request: { title: 'Fix login', html_url: 'https://github.com/owner/repo/pull/7' } },
    }),
  },
  {
    id: 'delivered',
    title: 'Package delivered',
    description: 'A delivery marks the matching package item done.',
    rule: {
      name: 'Delivered',
      subject: 'evt.shop.package.delivered',
      action: 'update_item',
      target: { by: 'label', label_key: 'tracking', expr: 'payload.tracking' },
      fields: { status: '"done"', tags: '["delivered"]', triaged: 'true' },
    },
    sample: json({ subject: 'evt.shop.package.delivered', id: 'shop-1z9-delivered', type: 'shop.package.delivered.v1', source: 'shop', time: '2026-11-15T09:00:00Z', payload: { tracking: '1Z9' } }),
  },
]

export const templateById = (id: string | undefined) => TEMPLATES.find((t) => t.id === id)

export function templateDraft(t: RuleTemplate): RuleDraft {
  const r = t.rule
  return draftFromRule({ name: r.name, description: r.description ?? '', enabled: true, subject: r.subject, when: r.when ?? '', action: r.action, target: r.target, fallback_create: r.fallback_create ?? false, fields: r.fields })
}
