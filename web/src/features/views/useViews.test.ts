import { describe, expect, it } from 'vitest'
import type { View } from '@/lib/api/types'
import { resolveStyledIcon } from '@/lib/styled-icon'
import { resolveIcon } from '@/lib/icons'
import { mergeSmartViews, type SmartViewEntry } from './useViews'

const sys = (slug: string, over: Partial<View>) => ({ id: 'vw_' + slug, slug, name: '', icon: '', icon_style: {}, system: true, item_count: 3, ...over }) as View

describe('mergeSmartViews', () => {
  it('carries the built-in view icon and style so it renders styled', () => {
    const style = { color: 'urgent', rotate: 90 as const }
    const [inbox, today] = mergeSmartViews([sys('inbox', { icon: 'flame', icon_style: style })]) as [SmartViewEntry, SmartViewEntry]
    expect(inbox.icon).toBe('flame')
    expect(inbox.icon_style).toEqual(style)
    expect(resolveStyledIcon(inbox.icon, inbox.icon_style)).not.toBe(resolveIcon('flame'))
    expect(today.icon_style).toBeUndefined()
  })

  it('falls back to the default icon when the server sends none', () => {
    const [inbox] = mergeSmartViews([sys('inbox', {})]) as [SmartViewEntry]
    expect(inbox.icon).toBe('inbox')
    expect(resolveStyledIcon(inbox.icon, inbox.icon_style)).toBe(resolveIcon('inbox'))
  })
})
