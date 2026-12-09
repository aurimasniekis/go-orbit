import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { AppWindow, Plus } from 'lucide-react'
import * as React from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { CopyButton } from '@/components/ui/code-block'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback'
import { allGrantsQuery, clientsQuery, deleteClient, oauthStatusQuery, rotateSecret } from '@/features/oauth/api'
import { CreateClientDialog } from '@/features/oauth/CreateClientDialog'
import { authLabel, hostOf, kindLabel, unusedClients } from '@/features/oauth/model'
import { OAuthOff } from '@/features/oauth/OAuthOff'
import { SecretDialog, type IssuedSecret } from '@/features/oauth/SecretDialog'
import { Meta, SettingsList, SettingsPage, SettingsRow, SettingsSection } from '@/features/settings/SettingsPage'
import { qk } from '@/lib/api/queries'
import type { OAuthClient } from '@/lib/api/types'
import { formatDate, relativeTime } from '@/lib/format'
import { useOrbitMutation } from '@/lib/mutation'

export const Route = createFileRoute('/_app/settings/oauth-clients')({ component: OAuthClients })

function OAuthClients() {
  const status = useQuery(oauthStatusQuery)
  const clients = useQuery(clientsQuery)
  const grants = useQuery(allGrantsQuery)
  const [adding, setAdding] = React.useState(false)
  const [issued, setIssued] = React.useState<IssuedSecret>()
  const [deleting, setDeleting] = React.useState<OAuthClient>()
  const [rotating, setRotating] = React.useState<OAuthClient>()
  const [clearing, setClearing] = React.useState(false)
  const remove = useOrbitMutation({
    mutationFn: (id: string) => deleteClient(id),
    reauth: true,
    invalidate: [qk.oauthClients, qk.oauthGrants],
    success: 'Client deleted with its connections.',
  })
  const rotate = useOrbitMutation({
    mutationFn: (id: string) => rotateSecret(id),
    reauth: true,
    invalidate: [qk.oauthClients],
    forget: true,
    onSuccess: (c) => setIssued({ name: c.client_name, clientId: c.client_id, secret: c.client_secret, rotated: true }),
  })
  const removeUnused = useOrbitMutation({
    mutationFn: async (list: OAuthClient[]) => {
      for (const c of list) await deleteClient(c.id)
      return list.length
    },
    reauth: true,
    invalidate: [qk.oauthClients],
    success: (n) => `Deleted ${n} unused ${n === 1 ? 'client' : 'clients'}.`,
  })

  const all = clients.data ?? []
  const statics = all.filter((c) => c.kind === 'static')
  const others = all.filter((c) => c.kind !== 'static')
  const connected = new Set((grants.data ?? []).map((g) => g.client_ref))
  const unused = grants.data ? unusedClients(all, grants.data) : []
  const enabled = status.data?.enabled ?? false

  return (
    <SettingsPage
      title="OAuth clients"
      description="Apps that can ask people to connect them to Orbit. Add the ones you trust here; others register themselves or are identified by a document they publish."
      actions={
        enabled && (
          <Button variant="primary" onClick={() => setAdding(true)}>
            <Plus aria-hidden="true" /> Add client
          </Button>
        )
      }
    >
      {(clients.isPending || status.isPending) && (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton className="h-16 rounded-lg" />
          <Skeleton className="h-16 rounded-lg" />
        </div>
      )}
      {clients.isError && <ErrorState title="Could not load OAuth clients" error={clients.error} onRetry={() => void clients.refetch()} />}
      {status.data && !status.data.enabled && <OAuthOff />}
      {clients.data && (
        <>
          <SettingsSection title="Added by an administrator" description="Shown as verified. Confidential clients authenticate with a secret you can rotate." bare>
            {statics.length === 0 ? (
              <div className="rounded-lg border border-dashed border-default">
                <EmptyState icon={AppWindow} title="No clients added." description="Apps that register themselves or publish a metadata document need no entry here." className="py-10" />
              </div>
            ) : (
              <SettingsList label="Clients added by an administrator">
                {statics.map((c) => (
                  <SettingsRow key={c.id}>
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 text-item text-primary">
                        <span className="truncate">{c.client_name}</span>
                        <Badge tone="accent">Verified</Badge>
                        <Badge>{authLabel(c)}</Badge>
                      </p>
                      <div className="mt-1.5 flex items-center gap-2">
                        <code className="min-w-0 truncate rounded-xs bg-elevated px-1.5 py-px font-mono text-micro text-secondary">{c.client_id}</code>
                        <CopyButton text={c.client_id} label={`Copy client ID of ${c.client_name}`} done="Client ID copied" />
                      </div>
                      <ul aria-label={`Redirect URIs of ${c.client_name}`} className="mt-2 flex flex-col gap-0.5 font-mono text-micro text-muted">
                        {c.redirect_uris.map((u) => (
                          <li key={u} className="break-all">
                            {u}
                          </li>
                        ))}
                      </ul>
                      <ul aria-label={`Permissions of ${c.client_name}`} className="mt-2 flex flex-wrap gap-1">
                        {(c.scopes ?? []).map((s) => (
                          <li key={s}>
                            <Badge className="font-mono">{s}</Badge>
                          </li>
                        ))}
                      </ul>
                      <Meta items={[`Created ${formatDate(c.created_at)}`, c.last_used_at ? `Used ${relativeTime(c.last_used_at)}` : 'Never used', c.secret_rotated_at && `Secret rotated ${formatDate(c.secret_rotated_at)}`]} />
                    </div>
                    <div className="flex flex-wrap gap-2 self-start sm:self-center">
                      {c.token_endpoint_auth_method !== 'none' && (
                        <Button size="md" onClick={() => setRotating(c)} aria-label={`Rotate secret of ${c.client_name}`} className="pointer-coarse:h-11">
                          Rotate secret
                        </Button>
                      )}
                      <Button size="md" variant="danger" onClick={() => setDeleting(c)} aria-label={`Delete client ${c.client_name}`} className="pointer-coarse:h-11">
                        Delete
                      </Button>
                    </div>
                  </SettingsRow>
                ))}
              </SettingsList>
            )}
          </SettingsSection>

          <SettingsSection
            title="Registered by apps"
            description="Apps that registered themselves or published a metadata document. Orbit keeps them until nobody has used them for a while; unverified apps show a warning on the consent page."
            bare
            actions={
              others.length > 0 && (
                <Button size="md" disabled={unused.length === 0 || !grants.data} onClick={() => setClearing(true)} className="pointer-coarse:h-11">
                  Delete unused ({unused.length})
                </Button>
              )
            }
          >
            {others.length === 0 ? (
              <div className="rounded-lg border border-dashed border-default">
                <EmptyState icon={AppWindow} title="Nothing registered yet." className="py-10" />
              </div>
            ) : (
              <SettingsList label="Clients registered by apps">
                {others.map((c) => (
                  <SettingsRow key={c.id}>
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 text-item text-primary">
                        <span className="truncate">{c.client_name}</span>
                        {c.kind === 'dcr' && <Badge>Unverified</Badge>}
                        {connected.has(c.id) ? <Badge tone="mcp">Connected</Badge> : <Badge>Unused</Badge>}
                      </p>
                      <Meta
                        items={[
                          c.kind === 'cimd' ? `Document at ${hostOf(c.client_id)}` : kindLabel(c.kind),
                          `Seen ${formatDate(c.created_at)}`,
                          c.last_used_at ? `Used ${relativeTime(c.last_used_at)}` : 'Never used',
                        ]}
                      />
                    </div>
                    <Button size="md" variant="danger" onClick={() => setDeleting(c)} aria-label={`Delete client ${c.client_name}`} className="self-start pointer-coarse:h-11 sm:self-center">
                      Delete
                    </Button>
                  </SettingsRow>
                ))}
              </SettingsList>
            )}
          </SettingsSection>
        </>
      )}

      <CreateClientDialog
        open={adding}
        onOpenChange={setAdding}
        scopes={status.data?.scopes ?? ['items.read']}
        onCreated={(c) => {
          setAdding(false)
          setIssued({ name: c.client_name, clientId: c.client_id, secret: c.client_secret })
        }}
      />
      <SecretDialog issued={issued} onClose={() => setIssued(undefined)} />
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(undefined)}
        title={`Delete “${deleting?.client_name ?? ''}”?`}
        description="Every connection this app holds is revoked and its pending requests are dropped. It has to register or be added again."
        confirmLabel="Delete client"
        tone="danger"
        onConfirm={() => (deleting ? remove.mutateAsync(deleting.id) : undefined)}
      />
      <ConfirmDialog
        open={!!rotating}
        onOpenChange={(o) => !o && setRotating(undefined)}
        title={`Rotate the secret of “${rotating?.client_name ?? ''}”?`}
        description="The old secret stops working at once; existing connections keep working. The new secret is shown once."
        confirmLabel="Rotate secret"
        onConfirm={() => (rotating ? rotate.mutateAsync(rotating.id) : undefined)}
      />
      <ConfirmDialog
        open={clearing}
        onOpenChange={setClearing}
        title={`Delete ${unused.length} unused ${unused.length === 1 ? 'client' : 'clients'}?`}
        description="Apps that registered themselves or published a metadata document and that nobody has connected. They can register again."
        confirmLabel="Delete unused"
        tone="danger"
        onConfirm={() => removeUnused.mutateAsync(unused)}
      />
    </SettingsPage>
  )
}
