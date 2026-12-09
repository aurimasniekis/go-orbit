import { describe, expect, it } from 'vitest'
import { callbackErrorMessage, readCallback, validateCalendarSearch } from './callback'

describe('callback params', () => {
  it('keeps a connected id and an error code, drops everything else', () => {
    expect(validateCalendarSearch({ connected: 'cal_01ABC', x: '1' })).toEqual({ connected: 'cal_01ABC' })
    expect(validateCalendarSearch({ error: 'denied' })).toEqual({ error: 'denied' })
    expect(validateCalendarSearch({ connected: '<script>', error: 'DROP TABLE' })).toEqual({})
    expect(validateCalendarSearch({ connected: 5 })).toEqual({})
  })

  it('reads success and each error code', () => {
    expect(readCallback({})).toBeNull()
    expect(readCallback({ connected: 'cal_1' })).toEqual({ kind: 'connected', accountId: 'cal_1' })
    for (const code of ['sign_in', 'state', 'denied', 'scope', 'no_refresh_token', 'failed']) {
      const r = readCallback({ error: code })
      expect(r).toMatchObject({ kind: 'error', code })
      expect(callbackErrorMessage(code)).not.toBe(callbackErrorMessage('nope'))
    }
    expect(readCallback({ error: 'denied' })).toMatchObject({ message: expect.stringContaining('declined') })
    expect(readCallback({ error: 'weird' })).toMatchObject({ kind: 'error' })
  })

  it('an error wins over connected', () => {
    expect(readCallback({ connected: 'cal_1', error: 'failed' })?.kind).toBe('error')
  })
})
