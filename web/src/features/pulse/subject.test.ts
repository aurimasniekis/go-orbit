import { describe, expect, it } from 'vitest'
import { eventSubjectProblem, subjectMatches, subjectProblem } from './subject'

describe('subjectProblem', () => {
  it.each(['evt.github.pr.>', 'evt.github.>', 'evt.shop.package.delivered', 'evt.github.*.opened', 'evt.home.sensors.water_leak', 'evt.a-b.c.d', '  evt.github.pr.>  '])('accepts %s', (s) => {
    expect(subjectProblem(s)).toBeUndefined()
  })

  it.each([
    ['', /Enter a subject/],
    ['github.pr.>', /start with evt\./],
    ['evt.>', /second token must name a domain/],
    ['evt.*.pr.opened', /second token must name a domain/],
    ['evt.orbit.>', /evt\.orbit\.>/],
    ['evt.orbit.item.created', /evt\.orbit\.>/],
    ['evt.github.pr', /at least evt\.<domain>\.<entity>\.<action>/],
    ['evt.github', /at least/],
    ['evt.GitHub.pr.>', /“GitHub” is not a valid token/],
    ['evt.github..pr.>', /empty token/],
    ['evt.github.pr.', /empty token/],
    ['evt.github.>.opened', /> is only allowed as the last token/],
    ['evt.github.pr*.>', /wildcard must be a whole token/],
    ['evt.' + 'a'.repeat(260), /at most 256/],
  ])('rejects %s', (s, want) => {
    expect(subjectProblem(s)).toMatch(want)
  })
})

describe('eventSubjectProblem', () => {
  it('accepts a concrete subject', () => expect(eventSubjectProblem('evt.github.pr.review_requested')).toBeUndefined())
  it('rejects wildcards and short subjects', () => {
    expect(eventSubjectProblem('evt.github.pr.>')).toMatch(/no wildcards/)
    expect(eventSubjectProblem('evt.github.pr')).toMatch(/at least/)
    expect(eventSubjectProblem('')).toMatch(/needs a subject/)
  })
})

describe('subjectMatches', () => {
  it.each([
    ['evt.github.pr.>', 'evt.github.pr.review_requested', true],
    ['evt.github.pr.>', 'evt.github.pr', false],
    ['evt.github.*.opened', 'evt.github.pr.opened', true],
    ['evt.github.*.opened', 'evt.github.pr.closed', false],
    ['evt.shop.package.delivered', 'evt.shop.package.delivered', true],
    ['evt.shop.package.delivered', 'evt.shop.package.delivered.x', false],
    ['evt.shop.>', 'evt.shop.package.delivered.x', true],
  ])('%s ~ %s = %s', (f, s, want) => {
    expect(subjectMatches(f, s)).toBe(want)
  })
})
