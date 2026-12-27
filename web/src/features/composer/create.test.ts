import { describe, expect, it } from 'vitest'
import vectors from '../../../../testdata/parse-vectors.json'
import { waveformFrom, formatDuration } from './audio'
import { buildCreateInput, EMPTY_TITLE } from './create'
import { clearDraft, DRAFT_KEY, emptyDraft, loadDraft, saveDraft } from './draft'
import type { ParseResult } from './parse/tokenize'

const NOW = new Date(2026, 10, 15, 10, 0)

describe('buildCreateInput', () => {
  it('reads text exactly as POST /items/capture does (every shared vector)', () => {
    for (const v of vectors as unknown as { name: string; text: string; expect: ParseResult }[]) {
      const r = buildCreateInput(v.text, { now: NOW, dismissedDates: ['today', 'now'] })
      if (!v.expect.title) {
        expect(r, v.name).toEqual({ ok: false, error: EMPTY_TITLE })
        continue
      }
      if (!r.ok) throw new Error(`${v.name}: ${r.error}`)
      const e = v.expect
      expect(r.input.title, v.name).toBe(e.title)
      expect(r.input.body_md ?? '', v.name).toBe(e.body_md)
      expect(r.input.labels ?? {}, v.name).toEqual(e.labels)
      expect(r.input.tags ?? [], v.name).toEqual(e.tags)
      expect(r.input.mentions ?? [], v.name).toEqual(e.mentions)
    }
  })

  it('says note when the draft is one, and leaves the default out', () => {
    expect(buildCreateInput('A link', { now: NOW, kind: 'note' })).toEqual({ ok: true, input: { title: 'A link', kind: 'note' } })
    expect(buildCreateInput('A task', { now: NOW, kind: 'task' })).toEqual({ ok: true, input: { title: 'A task' } })
  })

  it('adds the date phrase as a structured time and the uploads', () => {
    const r = buildCreateInput('Fix faucet urgency=high #home @partner tomorrow 9am', { now: NOW, attachmentIds: ['att_1'] })
    expect(r).toEqual({
      ok: true,
      input: {
        title: 'Fix faucet tomorrow 9am',
        labels: { urgency: 'high' },
        tags: ['home'],
        mentions: ['partner'],
        due_at: new Date(2026, 10, 16, 9).toISOString(),
        attachment_ids: ['att_1'],
      },
    })
  })

  it('honours a dismissed phrase and a due/start choice', () => {
    expect(buildCreateInput('Call tomorrow 9am', { now: NOW, dismissedDates: ['tomorrow 9am'] })).toEqual({ ok: true, input: { title: 'Call tomorrow 9am' } })
    expect(buildCreateInput('Trip fri 14:00', { now: NOW, dateRoles: { 'fri 14:00': 'start' } })).toEqual({
      ok: true,
      input: { title: 'Trip fri 14:00', start_at: new Date(2026, 10, 20, 14).toISOString() },
    })
  })

  it('does not read dates inside tokens or code', () => {
    const r = buildCreateInput('Check when=tomorrow `today`', { now: NOW })
    expect(r.ok && r.input.due_at).toBeFalsy()
  })
})

describe('draft persistence', () => {
  it('round-trips through storage and clears when empty', () => {
    clearDraft()
    expect(loadDraft()).toEqual(emptyDraft())
    const d = {
      text: 'Fix faucet #home tomorrow 9am',
      dismissedDates: ['tomorrow 9am'],
      dateRoles: {},
      attachments: [{ id: 'att_1', filename: 'a.jpg', kind: 'image', mime_type: 'image/jpeg', size_bytes: 3, thumb_url: '/t', meta: {} }],
    }
    saveDraft(d)
    expect(loadDraft()).toEqual(d)
    saveDraft(emptyDraft())
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull()
  })

  it('survives garbage in storage', () => {
    localStorage.setItem(DRAFT_KEY, '{not json')
    expect(loadDraft()).toEqual(emptyDraft())
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ text: 5, attachments: [null, { id: 'x' }] }))
    expect(loadDraft()).toMatchObject({ text: '', attachments: [{ id: 'x' }] })
    clearDraft()
  })
})

describe('audio meta', () => {
  it('reduces samples to peak bars scaled to 0..1', () => {
    const s = new Float32Array([0, 0.5, -1, 0.25, 0.1, 0, 0, -0.5])
    expect(waveformFrom(s, 4)).toEqual([0.5, 1, 0.1, 0.5])
    expect(waveformFrom(new Float32Array(10), 4)).toEqual([0, 0, 0, 0])
    expect(waveformFrom(new Float32Array(0))).toEqual([])
  })
  it('formats durations', () => {
    expect(formatDuration(42.4)).toBe('0:42')
    expect(formatDuration(62)).toBe('1:02')
    expect(formatDuration(3725)).toBe('1:02:05')
  })
})
