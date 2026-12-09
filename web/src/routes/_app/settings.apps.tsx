import { createFileRoute } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { Plug } from 'lucide-react'
import * as React from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback'
import { grantsQuery, oauthStatusQuery, revokeGrant } from '@/features/oauth/api'
import { hostOf, kindLabel } from '@/features/oauth/model'
import { OAuthOff } from '@/features/oauth/OAuthOff'
import { Meta, SettingsList, SettingsPage, SettingsRow } from '@/features/settings/SettingsPage'
import { qk } from '@/lib/api/queries'
import type { OAuthGrant } from '@/lib/api/types'
import { formatDate, relativeTime } from '@/lib/format'
import { useOrbitMutation } from '@/lib/mutation'

export const Route = createFileRoute('/_app/settings/apps')({ component: ConnectedApps })

function ConnectedApps() {
  const status = useQuery(oauthStatusQuery)
  const q = useQuery(grantsQuery)
  const [revoking, setRevoking] = React.useState<OAuthGrant>()
  const revoke = useOrbitMutation({
    mutationFn: (id: string) => revokeGrant(id),
    invalidate: [qk.oauthGrants],
    success: 'App disconnected. Its access stopped immediately.',
  })
  return (
    <SettingsPage
      title="Connected apps"
      description="Apps you let into Orbit with a sign-in, such as ChatGPT. Each can use only the permissions you approved, and you can disconnect it at any time."
    >
      {(q.isPending || status.isPending) && (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton className="h-16 rounded-lg" />
          <Skeleton className="h-16 rounded-lg" />
        </div>
      )}
      {q.isError && <ErrorState title="Could not load connected apps" error={q.error} onRetry={() => void q.refetch()} />}
      {status.data && !status.data.enabled && q.data?.length === 0 && <OAuthOff />}
      {status.data?.enabled && q.data?.length === 0 && (
        <div className="rounded-lg border border-dashed border-default">
          <EmptyState
            icon={Plug}
            title="No apps connected."
            description="Add Orbit as a connector in your assistant, using the server URL on the MCP page. It asks you to approve the connection here."
          />
        </div>
      )}
      {q.data && q.data.length > 0 && (
        <SettingsList label="Connected apps">
          {q.data.map((g) => (
            <SettingsRow key={g.id}>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-item text-primary">
                  <span className="truncate">{g.client_name}</span>
                  {g.client_kind === 'static' && <Badge tone="accent">Verified</Badge>}
                  {g.client_kind === 'dcr' && <Badge>Unverified</Badge>}
                </p>
                <Meta
                  items={[
                    g.client_kind === 'cimd' ? `From ${hostOf(g.client_id)}` : kindLabel(g.client_kind),
                    `Connected ${formatDate(g.created_at)}`,
                    g.last_used_at ? `Last used ${relativeTime(g.last_used_at)}` : 'Not used yet',
                    g.expires_at && `Reconnect by ${formatDate(g.expires_at)}`,
                  ]}
                />
                <ul aria-label={`Permissions of ${g.client_name}`} className="mt-2 flex flex-wrap gap-1">
                  {g.scopes.map((s) => (
                    <li key={s}>
                      <Badge className="font-mono">{s}</Badge>
                    </li>
                  ))}
                </ul>
              </div>
              <Button size="md" variant="danger" onClick={() => setRevoking(g)} aria-label={`Disconnect ${g.client_name}`} className="self-start pointer-coarse:h-11 sm:self-center">
                Disconnect
              </Button>
            </SettingsRow>
          ))}
        </SettingsList>
      )}
      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(o) => !o && setRevoking(undefined)}
        title={`Disconnect “${revoking?.client_name ?? ''}”?`}
        description="The app loses access at once and has to ask you to connect again."
        confirmLabel="Disconnect"
        tone="danger"
        onConfirm={() => (revoking ? revoke.mutateAsync(revoking.id) : undefined)}
      />
    </SettingsPage>
  )
}
