import { describe, expect, it } from 'vitest'
import { initialSelection, redirectTarget } from './connect'

const scope = (name: string, o: Partial<{ available: boolean; required: boolean }> = {}) => ({ name, description: name, available: true, required: false, ...o })

describe('initialSelection', () => {
  const scopes = [scope('items.read', { required: true }), scope('items.write'), scope('settings.read'), scope('automations.manage', { available: false })]
  it('ticks requested and previously granted scopes, plus required ones', () => {
    expect(initialSelection({ scopes, requested_scopes: ['items.write'], preselected_scopes: ['settings.read'] })).toEqual(['items.read', 'items.write', 'settings.read'])
  })
  it('keeps the required scope when nothing else is wanted', () => {
    expect(initialSelection({ scopes, requested_scopes: [], preselected_scopes: [] })).toEqual(['items.read'])
  })
  it('never ticks a scope the account cannot give or one that is not offered', () => {
    expect(initialSelection({ scopes, requested_scopes: ['automations.manage', 'root'], preselected_scopes: ['users.manage'] })).toEqual(['items.read'])
  })
})

describe('redirectTarget', () => {
  it('accepts web and app redirect URLs', () => {
    expect(redirectTarget('https://app.example.com/cb?code=x&state=y')).toBe('https://app.example.com/cb?code=x&state=y')
    expect(redirectTarget('http://127.0.0.1:8123/cb?code=x')).toBe('http://127.0.0.1:8123/cb?code=x')
    expect(redirectTarget('com.example.app:/cb?code=x')).toBe('com.example.app:/cb?code=x')
  })
  it('refuses scripts and junk', () => {
    expect(redirectTarget('javascript:alert(1)')).toBeUndefined()
    expect(redirectTarget('data:text/html,x')).toBeUndefined()
    expect(redirectTarget('/relative')).toBeUndefined()
    expect(redirectTarget('')).toBeUndefined()
    expect(redirectTarget(undefined)).toBeUndefined()
  })
})
