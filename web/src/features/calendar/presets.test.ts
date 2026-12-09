import { describe, expect, it } from 'vitest'
import { emptyCalDAVForm } from './form'
import { PRESETS, presetById, presetForUrl, urlAfterPreset } from './presets'

describe('presets', () => {
  it('prefill the server address of the guide', () => {
    expect(presetById('icloud').serverUrl).toBe('https://caldav.icloud.com')
    expect(presetById('fastmail').serverUrl).toBe('https://caldav.fastmail.com')
    expect(presetById('nextcloud').serverUrl).toBe('https://cloud.example.com/remote.php/dav')
    expect(presetById('other').serverUrl).toBe('')
    expect(emptyCalDAVForm('fastmail').serverUrl).toBe('https://caldav.fastmail.com')
  })

  it('every preset says where to make an app password', () => {
    for (const p of PRESETS) expect(p.passwordHint.length).toBeGreaterThan(20)
    expect(presetById('icloud').passwordHint).toContain('App-Specific Passwords')
  })

  it('switching preset replaces a pattern or empty value but keeps what the user typed', () => {
    expect(urlAfterPreset('https://caldav.icloud.com', 'fastmail')).toBe('https://caldav.fastmail.com')
    expect(urlAfterPreset('', 'nextcloud')).toBe('https://cloud.example.com/remote.php/dav')
    expect(urlAfterPreset('https://caldav.fastmail.com', 'other')).toBe('')
    expect(urlAfterPreset('https://dav.home.lan/', 'icloud')).toBe('https://dav.home.lan/')
  })

  it('recognises a provider from a stored server URL', () => {
    expect(presetForUrl('https://caldav.icloud.com')?.id).toBe('icloud')
    expect(presetForUrl('https://caldav.fastmail.com/')?.id).toBe('fastmail')
    expect(presetForUrl('https://x.org/remote.php/dav')?.id).toBe('nextcloud')
    expect(presetForUrl('https://radicale.lan/')).toBeUndefined()
    expect(presetForUrl(undefined)).toBeUndefined()
  })
})
