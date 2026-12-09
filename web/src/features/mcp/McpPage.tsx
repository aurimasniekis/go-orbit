import { Box } from 'lucide-react'
import * as React from 'react'
import { PageContainer, PageHeader } from '@/components/shell/PageHeader'
import { useInspectorParam } from '@/features/items/inspector-route'
import { ItemInspector, useInspectorMode } from '@/features/items/inspector/Inspector'
import { can, useSession } from '@/lib/session'
import { cn } from '@/lib/utils'
import { ActivityCard } from './ActivityCard'
import { AgentInbox } from './AgentInbox'
import { AssistantsCard } from './AssistantsCard'
import { ConnectCard } from './ConnectCard'
import { OAuthCard } from './OAuthCard'
import { CreateAssistantDialog, type IssuedToken } from './CreateAssistantDialog'
import { ToolsCard } from './ToolsCard'

/** McpPage: connect an assistant, triage what it captured, see who is connected and what it did, browse the tools. */
export function McpPage() {
  const { data: s } = useSession()
  const inspector = useInspectorParam()
  const pushed = useInspectorMode() === 'push' && !!inspector.itemId
  const canTokens = can(s, 'tokens.manage')
  const [creating, setCreating] = React.useState(false)
  // The new token lives in component state only: it is gone when the page is left.
  const [issued, setIssued] = React.useState<IssuedToken>()
  return (
    <div className={cn('transition-[margin] duration-200 ease-orbit', pushed && 'mr-[400px]')}>
      <PageContainer>
        <PageHeader title="MCP" icon={Box} back={{ to: '/more', label: 'More' }} description="Connect an AI assistant over the Model Context Protocol and see what it has been doing." />
        <div className="flex flex-col gap-8 pb-10">
          <ConnectCard origin={window.location.origin} issued={issued} canCreate={canTokens} onCreate={() => setCreating(true)} onClear={() => setIssued(undefined)} />
          <OAuthCard origin={window.location.origin} canManage={canTokens} />
          {can(s, 'items.read') && <AgentInbox onOpen={inspector.open} />}
          <div className="grid items-start gap-8 lg:grid-cols-2">
            <AssistantsCard canManage={canTokens} onCreate={() => setCreating(true)} />
            <ActivityCard canRead={can(s, 'audit.read')} />
          </div>
          <ToolsCard />
        </div>
        <CreateAssistantDialog
          open={creating}
          onOpenChange={setCreating}
          onCreated={(t) => {
            setCreating(false)
            setIssued(t)
          }}
        />
      </PageContainer>
      {inspector.itemId && <ItemInspector key={inspector.itemId} itemId={inspector.itemId} onClose={inspector.close} />}
    </div>
  )
}
