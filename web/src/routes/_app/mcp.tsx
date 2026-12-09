import { createFileRoute } from '@tanstack/react-router'
import { validateItemSearch } from '@/features/items/inspector-route'
import { McpPage } from '@/features/mcp/McpPage'

// ?item=itm_… opens the inspector over the agent inbox (linkable; Back closes it).
export const Route = createFileRoute('/_app/mcp')({ validateSearch: validateItemSearch, component: McpPage })
