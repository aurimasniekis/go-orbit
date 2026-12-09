import { describe, expect, it } from 'vitest'
import { normaliseTag, TAG_RE, LABEL_KEY_RE, labelValue, sourceAgent } from './labels'
import { snoozeOptions } from './snooze'
import { formatBytes, formatDuration, plainPreview } from './text'
import { makeLabelKey } from './test-fixtures'

describe('plainPreview', () => {
  it('strips Markdown to one line', () => {
    expect(plainPreview('# Heading\n\nSome **bold** and _it_ text with a [link](https://x.y).\n\n- one\n- [x] two')).toBe('Heading Some bold and it text with a link. one two')
  })
  it('drops code blocks and truncates', () => {
    expect(plainPreview('```\ncode\n```\nafter')).toBe('after')
    expect(plainPreview('a'.repeat(300), 10)).toBe('aaaaaaaaa…')
  })
})

describe('sizes and durations', () => {
  it('formats', () => {
    expect(formatBytes(820)).toBe('820 B')
    expect(formatBytes(14_200)).toBe('14 KB')
    expect(formatBytes(1_830_211)).toBe('1.8 MB')
    expect(formatDuration(42)).toBe('0:42')
    expect(formatDuration(3725)).toBe('1:02:05')
  })
})

describe('labels and tags', () => {
  it('validate and normalise', () => {
    expect(normaliseTag('#Home ')).toBe('home')
    expect(TAG_RE.test('diy-2026')).toBe(true)
    expect(TAG_RE.test('-bad')).toBe(false)
    expect(LABEL_KEY_RE.test('due_soon')).toBe(true)
    expect(LABEL_KEY_RE.test('1st')).toBe(false)
  })
  it('label values show their display name and colour', () => {
    expect(labelValue(makeLabelKey(), 'high')).toEqual({ name: 'High', tone: 'urgent' })
    // A value the key does not list gets a muted tint, the same one every time.
    const unknown = labelValue(makeLabelKey(), 'unknown')
    expect(unknown.name).toBe('unknown')
    expect(unknown.tone).toMatch(/^tint[1-6]$/)
    expect(labelValue(undefined, 'Unknown ').tone).toBe(unknown.tone)
    expect(labelValue(undefined, 'home').name).toBe('home')
    expect(labelValue(makeLabelKey({ values: [{ value: 'plain', name: 'Plain', color: '' }] } as never), 'plain').tone).toBe('neutral') // listed without a colour
    expect(labelValue(makeLabelKey({ key: 'effort', type: 'duration', values: [] }), '2h').tone).toBe('neutral') // quantities are not categories
  })
  it('sourceAgent names who captured it', () => {
    expect(sourceAgent('mcp', { agent: 'claude' })).toBe('Claude via MCP')
    expect(sourceAgent('mcp', {})).toBe('AI assistant via MCP')
    expect(sourceAgent('user', {})).toBe('You')
  })
})

describe('snoozeOptions', () => {
  it('offers later today, tomorrow, the weekend and next week at 9:00', () => {
    const wed = new Date(2026, 10, 11, 10, 0)
    const o = snoozeOptions(wed)
    expect(o.map((x) => x.id)).toEqual(['later', 'tomorrow', 'weekend', 'next-week'])
    expect(o[1]!.at).toEqual(new Date(2026, 10, 12, 9, 0))
    expect(o[2]!.at).toEqual(new Date(2026, 10, 14, 9, 0))
    expect(o[3]!.at).toEqual(new Date(2026, 10, 16, 9, 0))
  })
  it('skips the weekend on a weekend and later today late in the evening', () => {
    const sunNight = new Date(2026, 10, 15, 22, 0)
    expect(snoozeOptions(sunNight).map((x) => x.id)).toEqual(['tomorrow', 'next-week'])
  })
})
