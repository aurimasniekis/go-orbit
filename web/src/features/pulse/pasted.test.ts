import { describe, expect, it } from 'vitest'
import { eventText, jsonErrorPosition, parsePastedEvent, payloadAt, prettyPayload } from './pasted'

describe('parsePastedEvent', () => {
  it('accepts a full event and keeps only known keys', () => {
    const r = parsePastedEvent(JSON.stringify({ subject: ' evt.github.pr.review_requested ', id: 'e1', type: 't.v1', source: 'gh', time: '2026-11-15T09:00:00Z', payload: { a: 1 } }))
    expect(r).toEqual({ ok: true, event: { subject: 'evt.github.pr.review_requested', id: 'e1', type: 't.v1', source: 'gh', time: '2026-11-15T09:00:00Z', payload: { a: 1 } } })
  })

  it('accepts a minimal event and a text payload', () => {
    expect(parsePastedEvent('{"subject": "evt.a.b.c"}')).toEqual({ ok: true, event: { subject: 'evt.a.b.c' } })
    expect(parsePastedEvent('{"subject": "evt.a.b.c", "payload": "plain"}')).toEqual({ ok: true, event: { subject: 'evt.a.b.c', payload: 'plain' } })
  })

  it.each([
    ['', /Paste an event/],
    ['[1]', /JSON object/],
    ['null', /JSON object/],
    ['{"payload": {}}', /Add a "subject"/],
    ['{"subject": "evt.a.b.>"}', /no wildcards/],
    ['{"subject": "evt.a.b"}', /at least/],
    ['{"subject": "evt.a.b.c", "extra": 1}', /Unknown key “extra”/],
    ['{"subject": "evt.a.b.c", "id": 5}', /"id" must be a string/],
    ['{"subject": "evt.a.b.c", "time": "yesterday"}', /RFC 3339/],
    ['{"subject": "evt.a.b.c", "id": "' + 'x'.repeat(129) + '"}', /longer than 128/],
  ])('rejects %s', (text, want) => {
    const r = parsePastedEvent(text)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.message).toMatch(want)
  })

  it('says where the JSON breaks', () => {
    const text = '{\n  "subject": "evt.a.b.c",\n  "payload": {"a": 1,}\n}'
    const r = parsePastedEvent(text)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.message).toMatch(/not valid JSON/)
      expect(r.position).toBeGreaterThan(text.indexOf('"a"'))
      expect(r.position).toBeLessThanOrEqual(text.indexOf('}'))
    }
  })

  it('reads positions from the different engine messages', () => {
    expect(jsonErrorPosition('Unexpected token } in JSON at position 12', 'x')).toBe(12)
    expect(jsonErrorPosition('JSON.parse: expected property name at line 2 column 3 of the JSON data', 'ab\ncdef')).toBe(5)
    expect(jsonErrorPosition('Unexpected end of JSON input', 'abc')).toBe(3)
    expect(jsonErrorPosition('something else', 'abc')).toBeUndefined()
  })
})

describe('logged events', () => {
  it('turn into pasteable JSON', () => {
    const t = eventText({ subject: 'evt.a.b.c', event_id: 'e1', type: '', source: 's', event_time: '2026-11-15T09:00:00Z', payload: '{"x":1}' })
    expect(JSON.parse(t)).toEqual({ subject: 'evt.a.b.c', id: 'e1', source: 's', time: '2026-11-15T09:00:00Z', payload: { x: 1 } })
    expect(parsePastedEvent(t).ok).toBe(true)
  })
  it('keep a truncated payload as text', () => {
    const t = eventText({ subject: 'evt.a.b.c', event_id: 'e1', type: '', source: '', event_time: null, payload: '{"x": "abc' })
    expect(JSON.parse(t).payload).toBe('{"x": "abc')
  })
  it('pretty-print payloads', () => {
    expect(prettyPayload('{"a":1}')).toEqual({ text: '{\n  "a": 1\n}', json: true })
    expect(prettyPayload('hello')).toEqual({ text: 'hello', json: false })
  })
  it('payloadAt walks paths', () => {
    expect(payloadAt({ a: { b: { c: 1 } } }, ['a', 'b'])).toEqual({ c: 1 })
    expect(payloadAt({ a: 1 }, ['a', 'b'])).toBeUndefined()
  })
})
