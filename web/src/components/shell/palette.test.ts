import { Plus } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import type { SessionInfo } from '@/lib/session'
import { SMART_VIEWS } from '@/features/views/smart-views'
import { paletteFilter } from './CommandPalette'
import { collectPaletteEntries, groupEntries, registerPaletteEntries, type PaletteEnv } from './palette'

const member: SessionInfo = {
  authenticated: true,
  kind: 'user',
  permissions: ['items.read', 'items.write', 'tokens.manage'],
  auth_config: { password_login: true, oidc_enabled: false, require_totp: false, break_glass: false, password_min_bytes: 12 },
}
const env = (session: SessionInfo | undefined = member, layout: PaletteEnv['layout'] = 'desktop'): PaletteEnv => ({
  session,
  views: { smart: SMART_VIEWS, custom: [], status: 'unavailable' },
  layout,
})

describe('command palette entries', () => {
  it('includes smart views, navigation and core actions', () => {
    const ids = collectPaletteEntries(env()).map((e) => e.id)
    expect(ids).toEqual(expect.arrayContaining(['view.inbox', 'view.today', 'nav.mcp', 'settings.security', 'action.new-item', 'action.sign-out']))
  })

  it('hides entries the session may not use', () => {
    const ids = collectPaletteEntries(env()).map((e) => e.id)
    expect(ids).not.toContain('nav.pulse') // automations.manage
    expect(ids).not.toContain('settings.users') // users.manage
    expect(ids).toContain('settings.tokens')
  })

  it('offers the sidebar toggle only where there is a sidebar to toggle', () => {
    expect(collectPaletteEntries(env(member, 'desktop')).map((e) => e.id)).toContain('action.toggle-sidebar')
    expect(collectPaletteEntries(env(member, 'rail')).map((e) => e.id)).not.toContain('action.toggle-sidebar')
    expect(collectPaletteEntries(env(member, 'mobile')).map((e) => e.id)).not.toContain('action.toggle-sidebar')
    // Keyboard shortcuts are offered wherever there is a keyboard, not on phones.
    expect(collectPaletteEntries(env(member, 'rail')).map((e) => e.id)).toContain('action.shortcuts')
    expect(collectPaletteEntries(env(member, 'mobile')).map((e) => e.id)).not.toContain('action.shortcuts')
  })

  it('lets features register and unregister their own entries', () => {
    const off = registerPaletteEntries('test.feature', [{ id: 'test.thing', group: 'Testing', label: 'Do the thing', icon: Plus, perform: () => {} }])
    expect(collectPaletteEntries(env()).map((e) => e.id)).toContain('test.thing')
    const groups = groupEntries(collectPaletteEntries(env())).map(([g]) => g)
    expect(groups.indexOf('Actions')).toBeLessThan(groups.indexOf('Testing'))
    off()
    expect(collectPaletteEntries(env()).map((e) => e.id)).not.toContain('test.thing')
  })

  it('filters by every word, ranking label prefixes first', () => {
    expect(paletteFilter('x', 'sec', ['Security', 'password'])).toBe(1)
    expect(paletteFilter('x', 'pass', ['Security', 'password'])).toBeGreaterThan(0)
    expect(paletteFilter('x', 'pass', ['Security', 'password'])).toBeLessThan(paletteFilter('x', 'sec', ['Security']))
    expect(paletteFilter('x', 'nope', ['Security'])).toBe(0)
  })
})
