/**
 * Subject filters (docs/contracts/pulse.md "Rule"), checked in the browser the
 * same way the server checks them (internal/rules ValidateSubject), so the
 * editor can say what is wrong while typing. The server stays the authority.
 */

const TOKEN = /^[a-z0-9_-]+$/
export const MAX_SUBJECT = 256

/** subjectProblem explains why a rule's subject filter would be refused, or returns undefined. */
export function subjectProblem(input: string): string | undefined {
  const f = input.trim()
  if (!f) return 'Enter a subject filter, for example evt.github.pr.>'
  if (f.length > MAX_SUBJECT) return `Use at most ${MAX_SUBJECT} characters`
  if (!f.startsWith('evt.')) return 'Must start with evt.'
  const toks = f.split('.')
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!
    if (t === '>' && i === toks.length - 1) continue
    if (t === '*' || TOKEN.test(t)) continue
    if (t === '') return 'Remove the empty token (two dots in a row, or a dot at the end)'
    if (t === '>') return '> is only allowed as the last token'
    if (t.includes('*') || t.includes('>')) return `“${t}”: a wildcard must be a whole token, like evt.github.*.opened`
    return `“${t}” is not a valid token: use a-z, 0-9, _ and -`
  }
  if (toks[1] === '*' || toks[1] === '>') return 'The second token must name a domain: a wildcard there would also match Orbit’s own evt.orbit.> events'
  if (toks[1] === 'orbit') return 'Rules cannot listen to evt.orbit.>: Orbit does not consume its own events'
  if (toks[toks.length - 1] !== '>' && toks.length < 4) return 'Needs at least evt.<domain>.<entity>.<action>, or end in >'
  return undefined
}

/** eventSubjectProblem checks a concrete event subject (a pasted event): evt.<domain>.<entity>.<action>, no wildcards. */
export function eventSubjectProblem(input: string): string | undefined {
  const s = input.trim()
  if (!s) return 'The event needs a subject, for example evt.github.pr.review_requested'
  if (s.length > MAX_SUBJECT) return `The subject is longer than ${MAX_SUBJECT} characters`
  if (!s.startsWith('evt.')) return 'The subject must start with evt.'
  const toks = s.split('.')
  const bad = toks.find((t) => !TOKEN.test(t))
  if (bad !== undefined) return bad === '*' || bad === '>' ? 'An event subject has no wildcards' : `“${bad || '(empty)'}” is not a valid subject token: use a-z, 0-9, _ and -`
  if (toks.length < 4) return 'The subject needs at least evt.<domain>.<entity>.<action>'
  return undefined
}

/** subjectMatches mirrors the server's NATS-style match: * is one token, a final > one or more. */
export function subjectMatches(filter: string, subject: string): boolean {
  const f = filter.split('.')
  const s = subject.split('.')
  for (let i = 0; i < f.length; i++) {
    const t = f[i]
    if (t === '>') return i === f.length - 1 && s.length > i
    if (i >= s.length || (t !== '*' && t !== s[i])) return false
  }
  return f.length === s.length
}
