import { describe, expect, it } from 'vitest'
import { filterTools, groupTools, parseTools, toolNames, type OpenAPIDoc } from './tools'

const doc: OpenAPIDoc = {
  paths: {
    '/items': {
      get: { operationId: 'find-items', summary: 'Find items', 'x-mcp-tool': 'find_items', 'x-mcp-class': 'read', 'x-permission': 'items.read' },
      post: { operationId: 'create-item', summary: 'Create an item', 'x-mcp-tool': 'create_item', 'x-mcp-class': 'write', 'x-permission': 'items.write' },
    },
    '/items/{id}': {
      delete: { operationId: 'delete-item', summary: 'Delete an item', 'x-mcp-tool': 'delete_item', 'x-mcp-class': 'destructive', 'x-permission': 'items.write' },
    },
    '/tokens': { get: { operationId: 'list-tokens', summary: 'List API tokens', 'x-permission': 'tokens.manage' } },
    '/odd': { get: { operationId: 'odd', 'x-mcp-tool': 'odd', 'x-mcp-class': 'mystery' } },
  },
}

describe('parseTools', () => {
  it('keeps only operations with a tool name and a known class, sorted by name', () => {
    expect(parseTools(doc).map((t) => t.name)).toEqual(['create_item', 'delete_item', 'find_items'])
  })
  it('copes with a missing document', () => {
    expect(parseTools(undefined)).toEqual([])
  })
})

describe('groupTools', () => {
  it('orders Read, Write, Destructive and drops empty groups', () => {
    const g = groupTools(parseTools(doc))
    expect(g.map((x) => [x.kind, x.tools.map((t) => t.name)])).toEqual([
      ['read', ['find_items']],
      ['write', ['create_item']],
      ['destructive', ['delete_item']],
    ])
    expect(groupTools(parseTools(doc).filter((t) => t.kind === 'read')).map((x) => x.kind)).toEqual(['read'])
  })
})

describe('filterTools', () => {
  const tools = parseTools(doc)
  it('returns everything for an empty query', () => {
    expect(filterTools(tools, '  ')).toHaveLength(3)
  })
  it.each([
    ['create item', ['create_item']],
    ['DELETE', ['delete_item']],
    ['items.write', ['create_item', 'delete_item']],
    ['nothing here', []],
  ])('matches %s', (q, want) => {
    expect(filterTools(tools, q).map((t) => t.name)).toEqual(want)
  })
})

describe('toolNames', () => {
  it('maps operation ids to tool names', () => {
    expect(toolNames(parseTools(doc)).get('create-item')).toBe('create_item')
  })
})
