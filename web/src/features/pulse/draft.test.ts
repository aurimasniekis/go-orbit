import { describe, expect, it } from 'vitest'
import type { Rule } from './api'
import { inputOf } from './api'
import { addField, checkDraft, draftFromRule, draftToInput, duplicateDraft, emptyDraft, hasErrors, removeField, sameRule, setAction } from './draft'
import { TEMPLATES, templateDraft } from './templates'
import { checkInput } from './useRuleLab'

const rule: Rule = {
  id: 'rul_1',
  owner_id: 'usr_1',
  name: 'Review requests',
  description: '',
  enabled: true,
  subject: 'evt.github.pr.>',
  when: 'payload.requested_reviewer == "me"',
  action: 'create_item',
  fallback_create: false,
  fields: {
    title: '"Review: " + payload.pull_request.title',
    labels: '{"source": "github", "repo": slug(payload.repository)}',
    tags: '["review"]',
  },
  durable_name: 'orbit-rules-3f9c0a1b2c4d',
  created_at: '2026-11-15T09:00:00Z',
  updated_at: '2026-11-15T09:00:00Z',
  revision: 3,
}

describe('draft ⇄ API payload', () => {
  it('reads labels as rows and writes the same rule back', () => {
    const d = draftFromRule(rule)
    expect(d.labels).toMatchObject({ mode: 'rows', rows: [{ key: 'source', expr: '"github"' }, { key: 'repo', expr: 'slug(payload.repository)' }] })
    const { input, labels } = draftToInput(d)
    expect(input).toEqual({
      name: 'Review requests',
      description: '',
      enabled: true,
      subject: 'evt.github.pr.>',
      when: 'payload.requested_reviewer == "me"',
      action: 'create_item',
      fields: { title: rule.fields.title, labels: '{"source": "github", "repo": slug(payload.repository)}', tags: '["review"]' },
    })
    expect(labels?.spans).toHaveLength(2)
    expect(input.target).toBeUndefined()
    expect(input.fallback_create).toBeUndefined()
  })

  it('keeps a computed labels expression as one expression', () => {
    const d = draftFromRule({ ...rule, fields: { title: '"x"', labels: 'payload.labels' } })
    expect(d.labels).toEqual({ mode: 'expr', expr: 'payload.labels' })
    expect(draftToInput(d).input.fields.labels).toBe('payload.labels')
    expect(draftToInput(d).labels).toBeUndefined()
  })

  it('sends the update target and fallback only for update_item', () => {
    const t = templateDraft(TEMPLATES[1]!)
    const { input } = draftToInput(t)
    expect(input.action).toBe('update_item')
    expect(input.target).toEqual({ by: 'label', label_key: 'tracking', expr: 'payload.tracking' })
    expect(input.fallback_create).toBe(false)
    const byId = draftToInput({ ...t, targetBy: 'item_id', targetLabelKey: 'tracking' }).input
    expect(byId.target).toEqual({ by: 'item_id', expr: 'payload.tracking' })
  })

  it('sends expressions exactly as typed, so positions line up', () => {
    const d = { ...emptyDraft(), name: ' Name ', subject: ' evt.a.b.c ', fields: { title: '  payload.x ' } }
    const { input } = draftToInput(d)
    expect(input.name).toBe('Name')
    expect(input.subject).toBe('evt.a.b.c')
    expect(input.fields.title).toBe('  payload.x ')
  })

  it('round-trips the worked examples', () => {
    for (const t of TEMPLATES) {
      const { input } = draftToInput(templateDraft(t))
      expect(input.fields).toEqual(t.rule.fields)
      expect(input.subject).toBe(t.rule.subject)
      expect(input.when ?? '').toBe(t.rule.when ?? '')
    }
  })

  it('inputOf rebuilds a full replacement body', () => {
    expect(inputOf(rule, { enabled: false })).toEqual({ name: rule.name, description: '', enabled: false, subject: rule.subject, when: rule.when, action: 'create_item', fields: rule.fields })
    const upd = { ...rule, action: 'update_item' as const, target: { by: 'label' as const, label_key: 'k', expr: 'payload.k' }, fallback_create: true }
    expect(inputOf(upd)).toMatchObject({ target: { by: 'label', label_key: 'k', expr: 'payload.k' }, fallback_create: true })
  })

  it('duplicates under a new name', () => {
    expect(duplicateDraft(rule).name).toBe('Review requests (copy)')
  })
})

describe('editing', () => {
  it('detects changes but not reordered label rows ids', () => {
    const a = draftFromRule(rule)
    const b = draftFromRule(rule)
    expect(sameRule(a, b)).toBe(true)
    expect(sameRule(a, { ...b, when: '' })).toBe(false)
  })
  it('keeps a title on create rules', () => {
    const d = setAction(removeField({ ...emptyDraft(), action: 'update_item' }, 'title'), 'create_item')
    expect(d.fields.title).toBe('')
  })
  it('adds and removes fields', () => {
    let d = addField(emptyDraft(), 'labels')
    expect(d.labels).toMatchObject({ mode: 'rows', rows: [{ key: '', expr: '' }] })
    d = addField(d, 'due_at')
    expect(d.fields.due_at).toBe('')
    expect(removeField(d, 'labels').labels).toBeNull()
  })
})

describe('checkDraft', () => {
  it('passes the templates', () => {
    for (const t of TEMPLATES) expect(hasErrors(checkDraft(templateDraft(t)))).toBe(false)
  })
  it('finds what the server would refuse', () => {
    const d = { ...emptyDraft(), action: 'update_item' as const, fields: {}, labels: { mode: 'rows' as const, rows: [{ id: 'a', key: 'Bad', expr: '' }, { id: 'b', key: 'ok', expr: '1' }, { id: 'c', key: 'ok', expr: '2' }] } }
    const e = checkDraft(d)
    expect(e.name).toMatch(/name/)
    expect(e.subject).toMatch(/Enter a subject/)
    expect(e.labelRows.a).toEqual({ key: expect.stringMatching(/Lower-case/), expr: { message: 'Write an expression' } })
    expect(e.labelRows.b).toBeUndefined()
    expect(e.labelRows.c?.key).toMatch(/already set/)
    expect(e.targetExpr?.message).toMatch(/finds the item/)
    expect(e.targetLabelKey).toMatch(/Choose the label key/)
    expect(checkDraft({ ...d, fallbackCreate: true }).fields.title?.message).toMatch(/needs a title/)
  })
})

describe('checkInput (compile-only check)', () => {
  it('fills blanks so only expression problems remain', () => {
    const d = { ...emptyDraft(), fields: { title: '', body: 'payload.x +' }, labels: { mode: 'rows' as const, rows: [{ id: 'a', key: 'Bad Key', expr: 'payload.(' }, { id: 'b', key: 'k', expr: '' }] } }
    const { input, labels } = checkInput(d)
    expect(input.name).toBe('Draft')
    expect(input.subject).toBe('evt.check.rule.>')
    expect(input.fields).toEqual({ title: '""', body: 'payload.x +', labels: '{"k0": payload.(}' })
    expect(labels?.spans[0]?.rowId).toBe('a')
  })
})
