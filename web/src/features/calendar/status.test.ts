import { describe, expect, it } from 'vitest'
import type { Account } from './api'
import { accountStatus, linksLabel } from './status'

const s = (status: string, last_error?: string) => accountStatus({ status: status as Account['status'], last_error })

describe('accountStatus', () => {
  it('active is healthy', () => expect(s('active')).toMatchObject({ label: 'Active', tone: 'location', needsReauth: false }))
  it('needs_reauth asks to reconnect and keeps the redacted error', () => {
    expect(s('needs_reauth', 'the server refused this login (HTTP 401)')).toEqual({ label: 'Needs reconnecting', tone: 'time', needsReauth: true, error: 'the server refused this login (HTTP 401)' })
  })
  it('an active account with a last error shows as an error', () => expect(s('active', 'could not be reached')).toMatchObject({ label: 'Error', tone: 'urgent', error: 'could not be reached' }))
  it('ignores a blank error and treats unknown statuses as errors', () => {
    expect(s('active', '  ').label).toBe('Active')
    expect(s('weird').label).toBe('Error')
  })
  it('counts linked items', () => {
    expect([0, 1, 3].map(linksLabel)).toEqual(['No items on it yet', '1 item on it', '3 items on it'])
  })
})
