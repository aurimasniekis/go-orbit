import { describe, expect, it } from 'vitest'
import { fromExpr, isRepresentable, prefillFromFilter, toExpr, type Condition, type FilterModel } from './builder'
import { parse, tokenize } from './expr'

const c = (field: string, op: Condition['op'], value?: Condition['value']): Condition => ({ id: 'x', field, op, value })
const strip = (m: FilterModel) => ({ match: m.match, conditions: m.conditions.map(({ id: _id, ...rest }) => rest) })

describe('toExpr', () => {
  it('writes each kind of row', () => {
    const cases: [Condition, string][] = [
      [c('status', 'is', 'open'), 'status == "open"'],
      [c('status', 'none_of', ['done', 'archived']), 'status not in ["done", "archived"]'],
      [c('labels.urgency', 'any_of', ['high', 'medium']), 'labels.urgency in ["high", "medium"]'],
      [c('labels.project', 'set'), 'labels.project != nil'],
      [c('labels.effort', 'gt', 3), 'labels.effort > 3'],
      [c('tags', 'has', 'groceries'), '"groceries" in tags'],
      [c('tags', 'has_not', 'someday'), '!("someday" in tags)'],
      [c('mentions', 'has', 'partner'), '"partner" in mentions'],
      [c('title', 'contains', 'say "hi"'), 'title contains "say \\"hi\\""'],
      [c('due_at', 'overdue'), 'due_at < now()'],
      [c('due_at', 'today'), 'due_at >= today() && due_at < today() + days(1)'],
      [c('start_at', 'next_7'), 'start_at >= today() && start_at < today() + days(7)'],
      [c('created_at', 'before', '2026-12-01'), 'created_at < "2026-12-01"'],
      [c('has_attachments', 'yes'), 'has_attachments'],
      [c('has_reminders', 'no'), '!has_reminders'],
      [c('inbox', 'yes'), 'triaged_at == nil'],
      [c('owner', 'is'), 'owner == me()'],
      // A label "is not" also matches items without it; "has a value other than" needs it set.
      [c('labels.project', 'is_not', 'home'), '!(labels.project == "home")'],
      [c('labels.project', 'is_other', 'home'), 'labels.project != "home"'],
      [c('status', 'is_not', 'done'), 'status != "done"'],
    ]
    for (const [cond, want] of cases) expect(toExpr({ match: 'all', conditions: [cond] })).toBe(want)
  })

  it('joins rows and parenthesises ranges', () => {
    expect(toExpr({ match: 'all', conditions: [c('status', 'is_not', 'done'), c('due_at', 'next_7')] })).toBe(
      'status != "done" && (due_at >= today() && due_at < today() + days(7))',
    )
    expect(toExpr({ match: 'any', conditions: [c('tags', 'has', 'a'), c('due_at', 'today')] })).toBe('"a" in tags || (due_at >= today() && due_at < today() + days(1))')
  })

  it('leaves incomplete rows out', () => {
    expect(toExpr({ match: 'all', conditions: [c('status', 'is', ''), c('tags', 'has', 'x'), c('labels.a', 'any_of', [])] })).toBe('"x" in tags')
    expect(toExpr({ match: 'all', conditions: [] })).toBe('')
  })
})

describe('builder ⇄ expression round trip', () => {
  const models: FilterModel[] = [
    { match: 'all', conditions: [c('status', 'none_of', ['done', 'archived']), c('labels.project', 'is', 'home')] },
    { match: 'any', conditions: [c('tags', 'has', 'ideas'), c('tags', 'has', 'reading'), c('due_at', 'today')] },
    { match: 'all', conditions: [c('due_at', 'next_30'), c('has_place', 'yes'), c('inbox', 'no'), c('owner', 'is_not')] },
    { match: 'all', conditions: [c('labels.effort', 'lt', 2.5), c('title', 'starts', 'Buy'), c('body', 'not_contains', 'later')] },
    { match: 'all', conditions: [c('created_at', 'last_7'), c('completed_at', 'not_set'), c('mentions', 'has_not', 'bot')] },
    { match: 'all', conditions: [c('labels.project', 'is_not', 'home'), c('labels.urgency', 'is_other', 'low')] },
    { match: 'any', conditions: [c('labels.project', 'is_not', 'home'), c('status', 'is_not', 'done')] },
  ]
  for (const m of models) {
    it(toExpr(m), () => {
      const back = fromExpr(toExpr(m))
      expect(back.ok).toBe(true)
      if (back.ok) expect(strip(back.model)).toEqual(strip(m))
    })
  }

  it('reads hand-written variants of the same rows', () => {
    const r = fromExpr('status != "done" and ("groceries" in tags) AND has_attachments == true'.replace('AND', 'and'))
    expect(r.ok).toBe(true)
    if (r.ok) expect(strip(r.model).conditions).toEqual([{ field: 'status', op: 'is_not', value: 'done' }, { field: 'tags', op: 'has', value: 'groceries' }, { field: 'has_attachments', op: 'yes' }])
    // A range written without parentheses in an all-chain is still one row.
    const r2 = fromExpr('due_at >= today() && due_at < today() + days(7) && status == "open"')
    expect(r2.ok && strip(r2.model).conditions).toEqual([{ field: 'due_at', op: 'next_7' }, { field: 'status', op: 'is', value: 'open' }])
  })

  it('reads both meanings of a label "is not"', () => {
    const r = fromExpr('!(labels.project == "home") && labels.room != "attic" && not (labels.store == "rimi")')
    expect(r.ok && strip(r.model).conditions).toEqual([
      { field: 'labels.project', op: 'is_not', value: 'home' },
      { field: 'labels.room', op: 'is_other', value: 'attic' },
      { field: 'labels.store', op: 'is_not', value: 'rimi' },
    ])
    // Negated equality on fields that always have a value is not a builder row (the builder writes `!=`).
    expect(isRepresentable('!(status == "done")')).toBe(false)
  })

  it('an empty expression is an empty builder', () => {
    expect(fromExpr('  ')).toEqual({ ok: true, model: { match: 'all', conditions: [] } })
  })
})

describe('not representable', () => {
  const cases = [
    'status == "open" && (tags contains "x" || due_at < now())',
    'a == "1" && b == "2" || c == "3"',
    'due_at < today() + days(3)',
    'labels.x == labels.y',
    'title matches "^a"',
    'status == ',
    'due_at >= today() && due_at < today() + days(9)',
    'len(tags) > 2',
  ]
  for (const src of cases) it(src, () => expect(isRepresentable(src)).toBe(false))
})

describe('parser', () => {
  it('normalises words, chains and boolean comparisons', () => {
    expect(parse('not a and (b or c) or d')).toEqual(parse('!a && (b || c) || d'))
    expect(parse('a && (b && c)')).toEqual(parse('a && b && c'))
    expect(parse('has_place == false')).toEqual(parse('!has_place'))
    expect(parse('"x" not in tags')).toEqual(parse('!("x" in tags)'))
  })

  it('reports the position of a problem', () => {
    expect(() => parse('status == "open" &&')).toThrow(/end of the filter/)
    try {
      parse('status == )')
    } catch (e) {
      expect((e as { position: number }).position).toBe(10)
    }
  })

  it('tokenises with offsets in UTF-16 units', () => {
    const t = tokenize('title contains "café 🚀" && x').filter((x) => x.type !== 'ws')
    expect(t.map((x) => [x.type, x.start, x.end])).toEqual([
      ['ident', 0, 5],
      ['ident', 6, 14],
      ['str', 15, 24],
      ['op', 25, 27],
      ['ident', 28, 29],
    ])
  })
})

describe('prefillFromFilter', () => {
  it('collects required labels and tags', () => {
    expect(prefillFromFilter('"groceries" in tags && labels.store == "rimi" && status != "done"')).toEqual({ labels: { store: 'rimi' }, tags: ['groceries'] })
  })
  it('ignores any-of filters and unreadable ones', () => {
    expect(prefillFromFilter('"a" in tags || "b" in tags')).toEqual({ labels: {}, tags: [] })
    expect(prefillFromFilter('len(tags) > 1')).toEqual({ labels: {}, tags: [] })
  })
})
