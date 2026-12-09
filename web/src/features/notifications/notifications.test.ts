import { describe, expect, it } from 'vitest'
import { countdown, telegramDeepLink, type IntegrationsStatus } from './api'
import { integrationRows } from './IntegrationsCard'

describe('telegram link helpers', () => {
  const code = { code: 'K7M2Q9XRTA', command: '/link K7M2Q9XRTA', expires_at: '2026-12-08T10:10:00Z' }

  it('uses the server deep link, or builds one from the bot username', () => {
    expect(telegramDeepLink({ ...code, deep_link: 'https://t.me/orbit_bot?start=K7M2Q9XRTA' })).toBe('https://t.me/orbit_bot?start=K7M2Q9XRTA')
    expect(telegramDeepLink(code, 'orbit_bot')).toBe('https://t.me/orbit_bot?start=K7M2Q9XRTA')
    expect(telegramDeepLink(code)).toBeUndefined()
    expect(telegramDeepLink({ ...code, deep_link: 'javascript:alert(1)' }, 'bad name!')).toBeUndefined()
  })

  it('counts down to expiry', () => {
    const at = Date.parse('2026-12-08T10:00:00Z')
    expect(countdown(code.expires_at, at)).toEqual({ text: '10:00', expired: false, seconds: 600 })
    expect(countdown(code.expires_at, at + 541_500).text).toBe('0:59')
    expect(countdown(code.expires_at, at + 600_000)).toMatchObject({ text: '0:00', expired: true })
    expect(countdown(code.expires_at, at + 900_000).expired).toBe(true)
  })
})

describe('integrationRows', () => {
  const all: IntegrationsStatus = {
    telegram: { configured: true, mode: 'polling', bot_username: 'orbit_bot', linked: true, link_count: 2, links_url: '/api/v1/telegram/links', links: 2 },
    web_push: { configured: true, subscriptions: 1 },
    pulse: { enabled: true, connected: false },
    calendar: { caldav: { configured: true }, google: { configured: false }, accounts: [{ id: 'cal_1', provider: 'caldav', display_name: 'Fastmail', status: 'active' }] },
  }

  it('summarises each integration with a health and a short status', () => {
    expect(integrationRows(all).map((r) => [r.id, r.health, r.status])).toEqual([
      ['telegram', 'ok', 'Linked · 2 chats'],
      ['web_push', 'ok', '1 device'],
      ['pulse', 'attention', 'Not connected'],
      ['calendar', 'ok', '1 account'],
    ])
  })

  it('marks what is not set up, and calendar accounts that need reconnecting', () => {
    const rows = integrationRows({
      telegram: { configured: false, linked: false, link_count: 0, links_url: '/api/v1/telegram/links', links: 0 },
      web_push: { configured: true, subscriptions: 0 },
      pulse: { enabled: false, connected: true },
      calendar: { caldav: { configured: true }, google: { configured: true }, accounts: [] },
    })
    expect(rows.map((r) => [r.id, r.health, r.status])).toEqual([
      ['telegram', 'off', 'Not configured'],
      ['web_push', 'attention', 'No device enabled'],
      ['pulse', 'off', 'Not configured'],
      ['calendar', 'off', 'No account connected'],
    ])
    const reauth = integrationRows({ ...all, calendar: { ...all.calendar, accounts: [{ id: 'cal_1', provider: 'google', display_name: 'Google (a@b.c)', status: 'needs_reauth' }, { id: 'cal_2', provider: 'caldav', display_name: 'X', status: 'active' }] } })
    expect(reauth.find((r) => r.id === 'calendar')).toMatchObject({ health: 'attention', status: 'Needs reconnecting' })
  })
})
