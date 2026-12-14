import { describe, expect, it } from 'vitest'
import type { Person } from './api'
import { createInput, initialForm, patchFor, urlProblem } from './form'
import { newHeaderRow } from './headers'

const bot: Person = {
  id: 'per_1',
  handle: 'home-bot',
  display_name: 'Home bot',
  kind: 'webhook',
  color: 'mcp',
  icon: 'bot',
  icon_style: {},
  created_at: '2026-11-15T09:00:00Z',
  updated_at: '2026-11-15T09:00:00Z',
  revision: 2,
  webhook: { url: 'https://hooks.example.com/orbit', url_redacted: false, enabled: true, when: '', header_names: ['X-Api-Key'] },
}

describe('patchFor', () => {
  it('sends nothing when nothing changed, and never the stored headers', () => {
    expect(patchFor(bot, initialForm(bot))).toEqual({})
  })
  it('sends only changed fields', () => {
    const f = { ...initialForm(bot), displayName: 'Home helper', enabled: false, handle: '@Home-Helper' }
    expect(patchFor(bot, f)).toEqual({ display_name: 'Home helper', enabled: false, handle: 'home-helper' })
  })
  it('sends headers only after the user replaced them', () => {
    const f = { ...initialForm(bot), headersMode: 'replace' as const, headerRows: [{ ...newHeaderRow('X-Api-Key'), value: 'new' }] }
    expect(patchFor(bot, f)).toEqual({ headers: { 'X-Api-Key': 'new' } })
  })
  it('clears the filter with an empty string', () => {
    const withWhen = { ...bot, webhook: { ...bot.webhook, when: 'labels.room != nil' } }
    expect(patchFor(withWhen, { ...initialForm(withWhen), when: '  ' })).toEqual({ when: '' })
  })
})

describe('createInput', () => {
  it('normalises the handle and leaves out empty optionals', () => {
    const f = { ...initialForm(), handle: '@Jarvis', url: ' https://hooks.example.com/x ' }
    expect(createInput(f)).toEqual({ handle: 'jarvis', color: 'mcp', icon: 'bot', url: 'https://hooks.example.com/x', enabled: true })
  })
  it('includes filled headers and the filter', () => {
    const f = { ...initialForm(), handle: 'a', url: 'https://x.example', when: 'status != "done"', headerRows: [{ ...newHeaderRow('X-Key'), value: 'v' }, newHeaderRow()] }
    expect(createInput(f)).toMatchObject({ when: 'status != "done"', headers: { 'X-Key': 'v' } })
  })
})

describe('urlProblem', () => {
  it.each([
    ['https://hooks.example.com/orbit', false],
    ['http://hooks.example.com', false],
    ['', true],
    ['hooks.example.com', true],
    ['ftp://hooks.example.com', true],
    ['https://user:pw@hooks.example.com', true],
  ])('%j problem=%s', (u, bad) => expect(urlProblem(u) !== undefined).toBe(bad))
})

describe('icon style in the bot form', () => {
  it('sends icon_style on create only when set, and on patch only when changed', () => {
    const styled = { ...initialForm(), handle: 'jarvis', url: 'https://hooks.example.com/x', iconStyle: { color: 'urgent', rotate: 90 as const, v_flip: false } }
    expect(createInput(styled).icon_style).toEqual({ color: 'urgent', rotate: 90 })
    expect(createInput({ ...styled, iconStyle: {} })).not.toHaveProperty('icon_style')
    const person = { handle: 'jarvis', display_name: '', color: 'mcp', icon: 'bot', icon_style: { color: 'urgent', rotate: 90 }, webhook: { url: 'https://hooks.example.com/x', enabled: true, when: '' } } as never
    expect(patchFor(person, styled)).not.toHaveProperty('icon_style')
    expect(patchFor(person, { ...styled, iconStyle: {} }).icon_style).toEqual({})
  })
})
