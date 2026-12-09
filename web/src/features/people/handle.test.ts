import { describe, expect, it } from 'vitest'
import { normalizeHandle, validateHandle } from './handle'

describe('normalizeHandle', () => {
  it.each([
    ['@Home-Bot', 'home-bot'],
    ['  jarvis ', 'jarvis'],
    ['@@x', 'x'],
  ])('%s -> %s', (raw, want) => expect(normalizeHandle(raw)).toBe(want))
})

describe('validateHandle', () => {
  it.each([
    ['home-bot', true],
    ['@Home.Bot_2', true],
    ['_x_', true],
    ['a', true],
    ['', false],
    ['@', false],
    ['-bot', false],
    ['bot-', false],
    ['.bot', false],
    ['home bot', false],
    ['bot!', false],
    ['é', false],
    ['me', false],
    ['@ME', false],
    ['a'.repeat(48), true],
    ['a'.repeat(49), false],
  ])('%j valid=%s', (raw, ok) => expect(validateHandle(raw) === undefined).toBe(ok))

  it('reports a taken handle, ignoring case and @', () => {
    expect(validateHandle('@Home-Bot', ['home-bot'])).toBe('@home-bot is already taken')
    expect(validateHandle('other', ['home-bot'])).toBeUndefined()
  })
})
