import { KeyRound, Plus, X } from 'lucide-react'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { SettingsSection } from '@/features/settings/SettingsPage'
import { CodeBlock, CopyButton } from '@/components/ui/code-block'
import type { IssuedToken } from './CreateAssistantDialog'
import { mcpUrl, snippets, TOKEN_PLACEHOLDER, type SnippetId } from './snippets'

const valueBox =
  'no-scrollbar flex min-h-8 min-w-0 flex-1 items-center overflow-x-auto rounded-md border border-default bg-canvas px-3 font-mono text-[13px] whitespace-nowrap text-primary pointer-coarse:min-h-11'

/** ConnectCard: the server URL, a token flow and snippets for the common clients. */
export function ConnectCard({ origin, issued, canCreate, onCreate, onClear }: { origin: string; issued?: IssuedToken; canCreate: boolean; onCreate: () => void; onClear: () => void }) {
  const url = mcpUrl(origin)
  const [tab, setTab] = React.useState<SnippetId>('claude-code')
  const tabs = snippets(origin, issued?.token)
  return (
    <SettingsSection
      title="Connect an assistant"
      description="Point any MCP client at this server with an API token. Your assistant gets the same tools as the web app, limited to the token's permissions."
    >
      <div className="flex flex-col gap-5">
        <div>
          <p id="mcp-url-label" className="mb-1.5 text-meta text-secondary">
            Server URL
          </p>
          <div className="flex items-stretch gap-2">
            {/* tabIndex: a scrollable region must be reachable by keyboard. */}
            {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
            <code tabIndex={0} aria-labelledby="mcp-url-label" className={valueBox}>
              {url}
            </code>
            <CopyButton text={url} label="Copy URL" done="URL copied" />
          </div>
        </div>

        {issued ? (
          <div role="status" className="rounded-md border border-mcp/25 bg-mcp-soft p-3">
            <div className="flex items-start justify-between gap-3">
              <p className="text-[13px] leading-5 text-primary">
                <span className="font-medium">Token “{issued.name}” created.</span>{' '}
                <span className="text-secondary">This is the only time it is shown. It is filled into the snippets below until you leave this page.</span>
              </p>
              <Button size="icon-sm" variant="ghost" onClick={onClear} aria-label="Hide token" className="-mt-1 -mr-1 shrink-0 pointer-coarse:size-11">
                <X aria-hidden="true" />
              </Button>
            </div>
            <div className="mt-2.5 flex items-stretch gap-2">
              {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
              <code tabIndex={0} aria-label="New token" className={valueBox}>
                {issued.token}
              </code>
              <CopyButton text={issued.token} label="Copy token" done="Token copied" />
            </div>
          </div>
        ) : canCreate ? (
          <div className="flex flex-col items-start gap-3 rounded-md border border-dashed border-default p-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-[13px] leading-5 text-muted">
              The snippets below carry a <code className="font-mono text-secondary">{TOKEN_PLACEHOLDER}</code> placeholder. Create a token and Orbit fills it in for you.
            </p>
            <Button variant="primary" size="lg" onClick={onCreate} className="shrink-0 max-sm:w-full">
              <Plus aria-hidden="true" /> Create token for an assistant
            </Button>
          </div>
        ) : (
          <p className="flex items-start gap-2 text-[13px] leading-5 text-muted">
            <KeyRound className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            Creating tokens needs the tokens.manage permission. Ask an administrator for a token and paste it where the snippets say {TOKEN_PLACEHOLDER}.
          </p>
        )}

        <Tabs value={tab} onValueChange={(v) => setTab(v as SnippetId)}>
          <TabsList aria-label="Client">
            {tabs.map((t) => (
              <TabsTrigger key={t.id} value={t.id} className="pointer-coarse:h-11">
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {tabs.map((t) => (
            <TabsContent key={t.id} value={t.id} className="flex flex-col gap-3">
              <p className="text-[13px] leading-5 text-muted">{t.hint}</p>
              <CodeBlock caption={t.caption} code={t.code} copyLabel={`Copy ${t.label} snippet`} />
            </TabsContent>
          ))}
        </Tabs>
      </div>
    </SettingsSection>
  )
}
