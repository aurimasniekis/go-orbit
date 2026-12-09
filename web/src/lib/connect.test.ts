import { describe, expect, it } from 'vitest'
import { initialSelection, redirectTarget } from './connect'

const scope = (name: string, o: Partial<{ available: boolean; required: boolean }> = {}) => ({ name, description: name, available: true, required: false, ...o })

describe('initialSelection', () => {
  const scopes = [scope('items.read', { required: true }), scope('items.write'), scope('settings.read'), scope('automations.manage', { available: false })]
  it('ticks the server preselection plus the required scope', () => {
    expect(initialSelection({ scopes, preselected_scopes: ['settings.read'] })).toEqual(['items.read', 'settings.read'])
  })
  it('does not re-tick a scope that was left out before', () => {
    expect(initialSelection({ scopes, preselected_scopes: ['items.read'] })).toEqual(['items.read'])
  })
  it('keeps the required scope when nothing else is wanted', () => {
    expect(initialSelection({ scopes, preselected_scopes: [] })).toEqual(['items.read'])
  })
  it('never ticks a scope the account cannot give or one that is not offered', () => {
    expect(initialSelection({ scopes, preselected_scopes: ['automations.manage', 'root', 'users.manage'] })).toEqual(['items.read'])
  })
})

describe('redirectTarget', () => {
  it('accepts web and app redirect URLs', () => {
    expect(redirectTarget('https://app.example.com/cb?code=x&state=y')).toBe('https://app.example.com/cb?code=x&state=y')
    expect(redirectTarget('http://127.0.0.1:8123/cb?code=x')).toBe('http://127.0.0.1:8123/cb?code=x')
    expect(redirectTarget('com.example.app:/cb?code=x')).toBe('com.example.app:/cb?code=x')
  })
  it('given the consent redirect address, accepts only that address', () => {
    const cb = 'https://app.example.com/cb'
    expect(redirectTarget('https://app.example.com/cb?code=x', cb)).toBe('https://app.example.com/cb?code=x')
    expect(redirectTarget('https://evil.example.com/cb?code=x', cb)).toBeUndefined()
    expect(redirectTarget('https://app.example.com/other?code=x', cb)).toBeUndefined()
    expect(redirectTarget('http://app.example.com/cb?code=x', cb)).toBeUndefined()
    expect(redirectTarget('com.example.app:/cb?code=x', 'com.example.app:/cb')).toBe('com.example.app:/cb?code=x')
  })
  it('refuses scripts and junk', () => {
    expect(redirectTarget('javascript:alert(1)')).toBeUndefined()
    expect(redirectTarget('data:text/html,x')).toBeUndefined()
    expect(redirectTarget('/relative')).toBeUndefined()
    expect(redirectTarget('')).toBeUndefined()
    expect(redirectTarget(undefined)).toBeUndefined()
  })
})
