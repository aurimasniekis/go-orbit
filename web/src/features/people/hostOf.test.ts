import { describe, expect, it } from 'vitest'
import { hostOf } from './api'

describe('hostOf', () => {
  it.each([
    ['https://hooks.example.com/orbit', 'hooks.example.com'],
    ['https://hooks.example.com/…', 'hooks.example.com'],
    ['http://hooks.example.com:8443/x?y=1', 'hooks.example.com:8443'],
    ['not a url', 'not a url'],
  ])('%s -> %s', (url, want) => expect(hostOf(url)).toBe(want))
})
