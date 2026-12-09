import { describe, expect, it } from 'vitest'
import { actionPath, parsePayload, planNotification, safePath, sameKey, urlBase64ToBytes } from './push-payload'

const ORIGIN = 'https://orbit.example'
const reminder = {
  notification_id: 'ntf_01ABC',
  kind: 'reminder',
  title: 'Pay rent',
  body: 'Due Mon 16 Nov 10:00',
  item_id: 'itm_01XYZ',
  url: '/?item=itm_01XYZ',
  tag: 'item:itm_01XYZ',
  actions: [
    { action: 'done', title: 'Done' },
    { action: 'snooze_1h', title: 'Snooze 1h' },
  ],
  badge_count: 3,
}

describe('planNotification', () => {
  it('shows the server payload with its tag, link, buttons and badge', () => {
    const p = planNotification(reminder, ORIGIN, 2, 1000)
    expect(p.title).toBe('Pay rent')
    expect(p.options).toMatchObject({
      body: 'Due Mon 16 Nov 10:00',
      tag: 'item:itm_01XYZ',
      renotify: true,
      timestamp: 1000,
      data: { url: '/?item=itm_01XYZ', notification_id: 'ntf_01ABC', item_id: 'itm_01XYZ', actions: ['done', 'snooze_1h'] },
      actions: [
        { action: 'done', title: 'Done' },
        { action: 'snooze_1h', title: 'Snooze 1h' },
      ],
    })
    expect(p.badge).toBe(3)
  })

  it('leaves buttons out where the platform has none (iOS) and trims to the maximum', () => {
    expect(planNotification(reminder, ORIGIN, 0).options.actions).toBeUndefined()
    expect(planNotification(reminder, ORIGIN, 1).options.actions).toEqual([{ action: 'done', title: 'Done' }])
  })

  it('ignores unknown actions and falls back sensibly', () => {
    const p = planNotification({ notification_id: 'ntf_9', actions: [{ action: 'pwn', title: 'x' }] }, ORIGIN, 2)
    expect(p.title).toBe('Orbit')
    expect(p.options.tag).toBe('orbit:ntf_9')
    expect(p.options.actions).toBeUndefined()
    expect(p.options.data.url).toBe('/')
    expect(p.badge).toBeUndefined()
    expect(planNotification({ badge_count: 0 }, ORIGIN, 0).badge).toBe(0)
  })

  it('reads text payloads that are not JSON as the body', () => {
    expect(parsePayload('hello')).toEqual({ body: 'hello' })
    expect(parsePayload(JSON.stringify(reminder)).title).toBe('Pay rent')
    expect(parsePayload(undefined)).toEqual({})
  })
})

describe('links and actions', () => {
  it('keeps notification links on this origin', () => {
    expect(safePath('/?item=itm_1', ORIGIN)).toBe('/?item=itm_1')
    expect(safePath(`${ORIGIN}/today?item=itm_1`, ORIGIN)).toBe('/today?item=itm_1')
    expect(safePath('https://evil.example/', ORIGIN)).toBe('/')
    expect(safePath('//evil.example/x', ORIGIN)).toBe('/')
    expect(safePath('javascript:alert(1)', ORIGIN)).toBe('/')
  })

  it('builds the act-on-notification path only for known actions and ids', () => {
    expect(actionPath({ notification_id: 'ntf_01ABC' }, 'done')).toBe('/notifications/ntf_01ABC/actions/done')
    expect(actionPath({ notification_id: 'ntf_01ABC' }, 'snooze_1h')).toBe('/notifications/ntf_01ABC/actions/snooze_1h')
    expect(actionPath({ notification_id: 'ntf_01ABC' }, '')).toBeUndefined()
    expect(actionPath({ notification_id: 'ntf_01ABC' }, 'delete')).toBeUndefined()
    expect(actionPath({ notification_id: '../tokens' }, 'done')).toBeUndefined()
    expect(actionPath(undefined, 'done')).toBeUndefined()
  })

  it('decodes VAPID keys and compares them', () => {
    const k = urlBase64ToBytes('BAEC_-8')
    expect([...k]).toEqual([4, 1, 2, 255, 239])
    expect(sameKey(k.buffer, k)).toBe(true)
    expect(sameKey(new Uint8Array([4, 1]).buffer, k)).toBe(false)
    expect(sameKey(null, k)).toBe(false)
  })
})
