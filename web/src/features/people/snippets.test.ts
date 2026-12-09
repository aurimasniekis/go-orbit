import { describe, expect, it } from 'vitest'
import { SECRET_PLACEHOLDER, verifySnippet } from './snippets'

describe('verifySnippet', () => {
  it.each(['go', 'node'] as const)('%s: substitutes the secret exactly once', (lang) => {
    const code = verifySnippet(lang, 'whsec_abc123')
    expect(code).toContain('"whsec_abc123"')
    expect(code.split('whsec_abc123')).toHaveLength(2)
    expect(code).not.toContain(SECRET_PLACEHOLDER)
    expect(code).not.toContain('{{SECRET}}')
  })

  it.each(['go', 'node'] as const)('%s: keeps a placeholder until a secret exists', (lang) => {
    const code = verifySnippet(lang)
    expect(code).toContain(SECRET_PLACEHOLDER)
    expect(code).not.toContain('{{SECRET}}')
  })

  it('does not treat replacement patterns in the secret specially', () => {
    expect(verifySnippet('go', 'whsec_$&$1')).toContain('"whsec_$&$1"')
  })

  it('verifies as the guide says', () => {
    expect(verifySnippet('go', 'x')).toContain('hmac.Equal')
    expect(verifySnippet('node', 'x')).toContain('timingSafeEqual')
  })
})
