/**
 * The MCP tool list comes from the server's own OpenAPI document
 * (GET /api/v1/openapi.json): every operation carrying x-mcp-tool is a tool,
 * x-mcp-class says whether it reads, writes or destroys. Nothing is kept by hand.
 */

export type ToolKind = 'read' | 'write' | 'destructive'

export interface Tool {
  name: string
  kind: ToolKind
  permission: string
  summary: string
  operationId: string
}

export const KIND_ORDER: ToolKind[] = ['read', 'write', 'destructive']

export const KIND_INFO: Record<ToolKind, { label: string; description: string }> = {
  read: { label: 'Read', description: 'Look things up. Changes nothing.' },
  write: { label: 'Write', description: 'Create and change data.' },
  destructive: { label: 'Destructive', description: 'Delete data. Cannot be undone.' },
}

interface OpenAPIOperation {
  operationId?: string
  summary?: string
  'x-mcp-tool'?: string
  'x-mcp-class'?: string
  'x-permission'?: string
}

export interface OpenAPIDoc {
  paths?: Record<string, Record<string, OpenAPIOperation | undefined> | undefined>
}

const METHODS = ['get', 'put', 'post', 'delete', 'patch']

/** parseTools extracts the tools from an OpenAPI document, sorted by name. */
export function parseTools(doc: OpenAPIDoc | undefined): Tool[] {
  const out: Tool[] = []
  for (const item of Object.values(doc?.paths ?? {})) {
    for (const m of METHODS) {
      const op = item?.[m]
      const name = op?.['x-mcp-tool']
      const kind = op?.['x-mcp-class']
      if (!op || !name || !(KIND_ORDER as string[]).includes(kind ?? '')) continue
      out.push({ name, kind: kind as ToolKind, permission: op['x-permission'] ?? '', summary: op.summary ?? '', operationId: op.operationId ?? '' })
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

/** filterTools keeps tools whose name, summary or permission contains every word of the query. */
export function filterTools(tools: Tool[], query: string): Tool[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return tools
  return tools.filter((t) => {
    const hay = `${t.name} ${t.name.replace(/_/g, ' ')} ${t.summary} ${t.permission}`.toLowerCase()
    return words.every((w) => hay.includes(w))
  })
}

export interface ToolGroup {
  kind: ToolKind
  tools: Tool[]
}

/** groupTools splits tools into Read, Write, Destructive (in that order), dropping empty groups. */
export function groupTools(tools: Tool[]): ToolGroup[] {
  return KIND_ORDER.map((kind) => ({ kind, tools: tools.filter((t) => t.kind === kind) })).filter((g) => g.tools.length > 0)
}

/** toolNames maps an operation id ("create-item") to its tool name ("create_item"). */
export function toolNames(tools: Tool[]): Map<string, string> {
  return new Map(tools.filter((t) => t.operationId).map((t) => [t.operationId, t.name]))
}
