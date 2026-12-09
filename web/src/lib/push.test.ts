import { describe, expect, it } from 'vitest'
import { ApiError } from './api/client'
import { deviceLabel, isIOS, pushState, subscribeRefusal, type PushFacts } from './push'

const base: PushFacts = { supported: true, ios: false, standalone: false, permission: 'default', hasSubscription: false, registered: false, serverEnabled: true }

describe('pushState', () => {
  it.each<[string, Partial<PushFacts>, ReturnType<typeof pushState>]>([
    ['iPhone Safari tab needs the installed app first', { ios: true, supported: false }, 'needs-install'],
    ['iPhone Safari tab even when the API is present', { ios: true, supported: true }, 'needs-install'],
    ['installed iPhone app without push (older iOS)', { ios: true, standalone: true, supported: false }, 'unsupported'],
    ['installed iPhone app asks', { ios: true, standalone: true }, 'default'],
    ['no Push API', { supported: false }, 'unsupported'],
    ['server has push off', { serverEnabled: false, permission: 'granted' }, 'server-off'],
    ['server state unknown yet', { serverEnabled: null }, 'default'],
    ['never asked', {}, 'default'],
    ['blocked', { permission: 'denied' }, 'denied'],
    ['allowed, no subscription', { permission: 'granted' }, 'ready'],
    ['allowed, subscribed but the server lost it', { permission: 'granted', hasSubscription: true, registered: false }, 'ready'],
    ['subscribed', { permission: 'granted', hasSubscription: true, registered: true }, 'subscribed'],
    ['blocked after subscribing', { permission: 'denied', hasSubscription: true, registered: true }, 'denied'],
  ])('%s', (_name, facts, want) => {
    expect(pushState({ ...base, ...facts })).toBe(want)
  })
})

describe('device helpers', () => {
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
  const MAC_CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
  const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'
  const WIN_EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0'

  it('labels devices', () => {
    expect(deviceLabel(IPHONE, true)).toBe('iPhone app')
    expect(deviceLabel(IPHONE, false)).toBe('iPhone')
    expect(deviceLabel(MAC_CHROME, false)).toBe('Mac · Chrome')
    expect(deviceLabel(ANDROID, true)).toBe('Android · Chrome app')
    expect(deviceLabel(WIN_EDGE, false)).toBe('Windows · Edge')
  })

  it('detects iOS, including iPadOS that reports a Mac', () => {
    expect(isIOS({ userAgent: IPHONE, platform: 'iPhone', maxTouchPoints: 5 })).toBe(true)
    expect(isIOS({ userAgent: MAC_CHROME, platform: 'MacIntel', maxTouchPoints: 5 })).toBe(true)
    expect(isIOS({ userAgent: MAC_CHROME, platform: 'MacIntel', maxTouchPoints: 0 })).toBe(false)
  })
})

describe('subscribeRefusal', () => {
  const endpoint = 'https://push.example.net/send/abc'
  it('names the push host and push.allowed_hosts when the host is not allow-listed', () => {
    const e = new ApiError(422, 'validation_failed', 'invalid', undefined, {
      fields: [{ field: 'endpoint', message: 'is not a known web push service (FCM, Mozilla, Apple, Windows); an operator can add hosts in push.allowed_hosts' }],
    })
    expect(subscribeRefusal(e, endpoint)).toBe('This browser’s push service (push.example.net) is not one Orbit sends to. Whoever runs this server can add it to push.allowed_hosts.')
  })
  it('passes other endpoint problems on, and says when push is off', () => {
    const e = new ApiError(422, 'validation_failed', 'invalid', undefined, { fields: [{ field: 'endpoint', message: 'must be an https URL' }] })
    expect(subscribeRefusal(e, endpoint)).toBe('This browser’s push service (push.example.net) was refused: it must be an https URL.')
    expect(subscribeRefusal(new ApiError(409, 'conflict', 'push is disabled'), endpoint)).toBe('Push notifications are turned off on this server.')
    expect(subscribeRefusal(new ApiError(500, 'internal', 'boom'), endpoint)).toBeUndefined()
    expect(subscribeRefusal(new Error('x'), endpoint)).toBeUndefined()
  })
})
