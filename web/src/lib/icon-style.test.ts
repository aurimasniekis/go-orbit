import { describe, expect, it } from 'vitest'
import { compactIconStyle, contrastRatio, DEFAULT_CUSTOM_COLOR, hexOf, iconColor, iconCSS, iconStyleKey, iconTransform, isDefaultIconStyle, isIconColor, normalizeIconStyle } from './icon-style'

describe('icon style', () => {
  it('maps colour tokens to theme variables and passes #rrggbb through', () => {
    expect(iconColor('urgent')).toBe('var(--accent-urgent-fg)')
    expect(iconColor('primary')).toBe('var(--accent-primary-fg)')
    expect(iconColor('neutral')).toBe('var(--text-secondary)')
    expect(iconColor('#A1b2C3')).toBe('#A1b2C3')
    expect(iconColor('')).toBeUndefined()
    expect(iconColor(undefined)).toBeUndefined()
    // Anything the server refuses never reaches CSS.
    expect(iconColor('red')).toBeUndefined()
    expect(iconColor('#abc')).toBeUndefined()
    expect(iconColor('var(--x)')).toBeUndefined()
  })

  it('accepts what the server accepts', () => {
    for (const c of ['', 'neutral', 'primary', 'time', 'location', 'urgent', 'mcp', '#000000', '#FFffFF']) expect(isIconColor(c)).toBe(true)
    for (const c of ['red', '#abcd', '#gggggg', 'url(x)']) expect(isIconColor(c)).toBe(false)
  })

  it('normalizes missing and refused fields to the default', () => {
    expect(normalizeIconStyle(undefined)).toEqual({ color: '', rotate: 0, h_flip: false, v_flip: false })
    expect(normalizeIconStyle({ color: 'nope', rotate: 45 as never })).toEqual({ color: '', rotate: 0, h_flip: false, v_flip: false })
    expect(isDefaultIconStyle({})).toBe(true)
    expect(isDefaultIconStyle({ v_flip: true })).toBe(false)
    expect(iconStyleKey({})).toBe(iconStyleKey(null))
    expect(iconStyleKey({ color: 'mcp' })).not.toBe(iconStyleKey({ color: 'time' }))
  })

  it('flips before rotating, as Iconify does', () => {
    expect(iconTransform({})).toBeUndefined()
    expect(iconTransform({ rotate: 90 })).toBe('rotate(90deg)')
    expect(iconTransform({ h_flip: true })).toBe('scale(-1, 1)')
    expect(iconTransform({ rotate: 270, h_flip: true, v_flip: true })).toBe('rotate(270deg) scale(-1, -1)')
    expect(iconCSS({ color: 'time', rotate: 180 })).toEqual({ color: 'var(--accent-time-fg)', transform: 'rotate(180deg)' })
    expect(iconCSS({})).toEqual({})
  })
})

describe('icon style helpers for the picker', () => {
  it('compacts a style to its non-default fields', () => {
    expect(compactIconStyle({ color: 'urgent', rotate: 0, h_flip: false, v_flip: true })).toEqual({ color: 'urgent', v_flip: true })
    expect(compactIconStyle({ color: 'nope', rotate: 45 as never })).toEqual({})
    expect(compactIconStyle(null)).toEqual({})
  })

  it('measures WCAG contrast of #rrggbb colours', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5)
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5)
    expect(contrastRatio('#161920', '#161920')).toBeCloseTo(1, 5)
    expect(contrastRatio('#222a35', '#161920')!).toBeLessThan(3)
    expect(contrastRatio('red', '#ffffff')).toBeNull()
  })

  it('writes hex colours', () => {
    expect(hexOf(0xabc)).toBe('#000abc')
    expect(DEFAULT_CUSTOM_COLOR).toBe('#6366f1')
  })
})
