import { describe, expect, it } from 'vitest'
import { Inbox, ShoppingCart } from 'lucide-react'
import { fallbackIcon, iconNames, isIconName, resolveIcon } from './icons'

describe('icon registry', () => {
  it('resolves allow-listed kebab-case lucide names', () => {
    expect(resolveIcon('inbox')).toBe(Inbox)
    expect(resolveIcon('shopping-cart')).toBe(ShoppingCart)
    expect(resolveIcon('  Shopping-Cart ')).toBe(ShoppingCart)
  })

  it('falls back for unknown, empty and prototype names', () => {
    for (const n of ['not-an-icon', '', null, undefined, 'constructor', '__proto__', 'toString']) {
      expect(resolveIcon(n)).toBe(fallbackIcon)
    }
    expect(isIconName('constructor')).toBe(false)
  })

  it('lists names sorted for pickers', () => {
    expect(iconNames.length).toBeGreaterThan(50)
    expect([...iconNames].sort()).toEqual(iconNames)
    for (const n of iconNames) expect(resolveIcon(n)).not.toBe(fallbackIcon)
  })
})
