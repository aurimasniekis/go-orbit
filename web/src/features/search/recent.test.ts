import { beforeEach, describe, expect, it } from 'vitest'
import { clearRecent, loadRecent, pushRecent, RECENT_KEY, RECENT_MAX, removeRecent } from './recent'

beforeEach(() => localStorage.clear())

describe('recent searches', () => {
  it('keeps the newest first and collapses case-insensitive repeats', () => {
    pushRecent('faucet')
    pushRecent('ryokan')
    expect(pushRecent('  Faucet ')).toEqual(['Faucet', 'ryokan'])
    expect(loadRecent()).toEqual(['Faucet', 'ryokan'])
  })

  it('ignores blank queries and normalises whitespace', () => {
    expect(pushRecent('   ')).toEqual([])
    expect(pushRecent('oat   milk')).toEqual(['oat milk'])
  })

  it('keeps at most RECENT_MAX', () => {
    for (let i = 0; i < RECENT_MAX + 4; i++) pushRecent(`q${i}`)
    const list = loadRecent()
    expect(list).toHaveLength(RECENT_MAX)
    expect(list[0]).toBe(`q${RECENT_MAX + 3}`)
  })

  it('removes one and clears all', () => {
    pushRecent('a')
    pushRecent('b')
    expect(removeRecent('a')).toEqual(['b'])
    expect(clearRecent()).toEqual([])
    expect(localStorage.getItem(RECENT_KEY)).toBeNull()
  })

  it('survives corrupt storage', () => {
    localStorage.setItem(RECENT_KEY, '{nope')
    expect(loadRecent()).toEqual([])
    localStorage.setItem(RECENT_KEY, JSON.stringify(['ok', 3, '', null]))
    expect(loadRecent()).toEqual(['ok'])
  })

  it('works without storage', () => {
    expect(loadRecent(null)).toEqual([])
    expect(pushRecent('x', null)).toEqual([])
  })
})
