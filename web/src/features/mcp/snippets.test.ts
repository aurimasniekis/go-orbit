import { describe, expect, it } from 'vitest'
import { mcpUrl, snippets, TOKEN_PLACEHOLDER, type SnippetId } from './snippets'

describe('mcpUrl', () => {
  it.each([
    ['https://orbit.example.com', 'https://orbit.example.com/api/v1/mcp'],
    ['http://127.0.0.1:8080', 'http://127.0.0.1:8080/api/v1/mcp'],
    ['https://orbit.example.com/', 'https://orbit.example.com/api/v1/mcp'],
  ])('builds the endpoint from %s', (origin, want) => {
    expect(mcpUrl(origin)).toBe(want)
  })
})

describe('snippets', () => {
  const byId = (token?: string) => Object.fromEntries(snippets('https://orbit.example.com', token).map((s) => [s.id, s.code])) as Record<SnippetId, string>

  it('keeps a visible placeholder until a token exists', () => {
    for (const code of Object.values(byId())) expect(code).toContain(TOKEN_PLACEHOLDER)
  })

  it('substitutes the token everywhere', () => {
    const all = byId('orb_secret123')
    for (const code of Object.values(all)) {
      expect(code).toContain('orb_secret123')
      expect(code).not.toContain(TOKEN_PLACEHOLDER)
    }
  })

  it('writes the Claude Code command', () => {
    expect(byId('orb_x')['claude-code']).toBe('claude mcp add --transport http orbit https://orbit.example.com/api/v1/mcp --header "Authorization: Bearer orb_x"')
  })

  it('writes valid JSON for the config tab', () => {
    const cfg = JSON.parse(byId('orb_x').json)
    expect(cfg.mcpServers.orbit).toEqual({ type: 'http', url: 'https://orbit.example.com/api/v1/mcp', headers: { Authorization: 'Bearer orb_x' } })
  })

  it('passes the token to stdio through the environment, not arguments', () => {
    const code = byId('orb_x').stdio
    expect(code).toContain('export ORBIT_TOKEN=orb_x')
    expect(code).toContain('export ORBIT_ENDPOINT=https://orbit.example.com')
    expect(code.split('\n').at(-1)).toBe('orbit mcp stdio')
  })
})
