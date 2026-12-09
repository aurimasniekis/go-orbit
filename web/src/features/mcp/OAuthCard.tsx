import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ChevronRight } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { CopyButton } from '@/components/ui/code-block'
import { Skeleton } from '@/components/ui/feedback'
import { grantsQuery, oauthStatusQuery } from '@/features/oauth/api'
import { SettingsSection } from '@/features/settings/SettingsPage'
import { mcpUrl } from './snippets'

/** OAuthCard: whether apps such as ChatGPT can connect with a sign-in instead of a token, and how. */
export function OAuthCard({ origin, canManage }: { origin: string; canManage: boolean }) {
  const status = useQuery(oauthStatusQuery)
  const grants = useQuery({ ...grantsQuery, enabled: canManage && !!status.data?.enabled })
  const url = mcpUrl(origin)
  const on = status.data?.enabled
  return (
    <SettingsSection
      title="Connect ChatGPT and other apps"
      description="Apps that support OAuth connect with a sign-in and a consent page: no token to paste, and you choose what each may do."
      actions={status.data && <Badge tone={on ? 'mcp' : 'neutral'}>{on ? 'OAuth on' : 'OAuth off'}</Badge>}
    >
      {status.isPending && <Skeleton className="h-16 rounded-md" aria-busy="true" />}
      {status.data && !on && (
        <p className="text-[13px] leading-5 text-muted">
          OAuth is not switched on for this server. An administrator can enable it with <code className="font-mono text-secondary">mcp.oauth.enabled</code>. API tokens above keep working.
        </p>
      )}
      {on && (
        <div className="flex flex-col gap-4">
          <div>
            <p id="oauth-url-label" className="mb-1.5 text-meta text-secondary">
              MCP server URL for the app
            </p>
            <div className="flex items-stretch gap-2">
              {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
              <code tabIndex={0} aria-labelledby="oauth-url-label" className="no-scrollbar flex min-h-8 min-w-0 flex-1 items-center overflow-x-auto rounded-md border border-default bg-canvas px-3 font-mono text-[13px] whitespace-nowrap text-primary pointer-coarse:min-h-11">
                {url}
              </code>
              <CopyButton text={url} label="Copy URL for the app" done="URL copied" />
            </div>
          </div>
          <ul aria-label="What apps can do" className="flex flex-col gap-1 text-[13px] leading-5 text-muted">
            <li>{status.data?.metadataDocuments ? 'Apps that publish a client metadata document, such as ChatGPT, are recognised by it.' : 'Apps must be added by an administrator first.'}</li>
            <li>{status.data?.registration ? 'Other apps may register themselves; they are shown as unverified.' : 'Apps cannot register themselves.'}</li>
            <li>Permissions an app can be granted: {status.data?.scopes.map((s) => <code key={s} className="mr-1 font-mono text-secondary">{s}</code>)}</li>
          </ul>
          {canManage && (
            <Link to="/settings/apps" className="inline-flex h-8 items-center gap-0.5 self-start rounded-md text-[13px] text-accent-fg hover:underline pointer-coarse:h-11">
              Connected apps{grants.data ? ` (${grants.data.length})` : ''} <ChevronRight className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </Link>
          )}
        </div>
      )}
    </SettingsSection>
  )
}
