import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Bot, ChevronRight, TriangleExclamationPoint } from 'lucide-react'
import * as React from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback'
import { Meta, SettingsList, SettingsRow, SettingsSection } from '@/features/settings/SettingsPage'
import { api } from '@/lib/api/client'
import { qk, tokensQuery } from '@/lib/api/queries'
import type { Token } from '@/lib/api/types'
import { formatDate, relativeTime } from '@/lib/format'
import { useOrbitMutation } from '@/lib/mutation'

/** AssistantsCard lists API tokens (the credentials assistants connect with) and revokes them. */
export function AssistantsCard({ canManage, onCreate }: { canManage: boolean; onCreate: () => void }) {
  const q = useQuery({ ...tokensQuery, enabled: canManage })
  const [revoking, setRevoking] = React.useState<Token>()
  const revoke = useOrbitMutation({
    mutationFn: (id: string) => api(`/tokens/${id}`, { method: 'DELETE' }),
    invalidate: [qk.tokens],
    success: 'Token revoked. It stopped working immediately.',
  })
  return (
    <SettingsSection
      title="Connected assistants"
      description="Every API token that can reach this server."
      bare
      actions={
        canManage && (
          <Link to="/settings/tokens" className="inline-flex h-8 items-center gap-0.5 rounded-md text-[13px] text-accent-fg hover:underline pointer-coarse:h-11">
            All tokens <ChevronRight className="size-4" strokeWidth={1.75} aria-hidden="true" />
          </Link>
        )
      }
    >
      {!canManage && (
        <p className="rounded-lg border border-subtle bg-surface p-4 text-[13px] leading-5 text-muted">Managing tokens needs the tokens.manage permission.</p>
      )}
      {canManage && q.isPending && (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton className="h-16 rounded-lg" />
          <Skeleton className="h-16 rounded-lg" />
        </div>
      )}
      {canManage && q.isError && (
        <div className="rounded-lg border border-subtle bg-surface">
          <ErrorState title="Could not load tokens" error={q.error} onRetry={() => void q.refetch()} className="py-10" />
        </div>
      )}
      {q.data && q.data.length === 0 && (
        <div className="rounded-lg border border-dashed border-default">
          <EmptyState
            icon={Bot}
            title="No assistants connected yet."
            description="Create a token above and paste a snippet into your client."
            className="py-10"
            action={
              <Button variant="primary" size="lg" onClick={onCreate}>
                Create token
              </Button>
            }
          />
        </div>
      )}
      {q.data && q.data.length > 0 && (
        <SettingsList label="Connected assistants">
          {q.data.map((t) => (
            <SettingsRow key={t.id}>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-item text-primary">
                  <span className="truncate">{t.name}</span>
                  <code className="rounded-xs bg-elevated px-1.5 py-px font-mono text-micro text-secondary">
                    {t.prefix}…{t.last4}
                  </code>
                </p>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {t.root ? (
                    <Badge tone="urgent">
                      <TriangleExclamationPoint aria-hidden="true" /> Root
                    </Badge>
                  ) : (
                    t.grants.map((g) => (
                      <Badge key={g} className="font-mono">
                        {g}
                      </Badge>
                    ))
                  )}
                </div>
                <Meta items={[`Created ${formatDate(t.created_at)}`, t.last_used_at ? `Used ${relativeTime(t.last_used_at)}` : 'Never used']} />
              </div>
              <Button size="md" variant="danger" onClick={() => setRevoking(t)} aria-label={`Revoke token ${t.name}`} className="self-start pointer-coarse:h-11 sm:self-center">
                Revoke
              </Button>
            </SettingsRow>
          ))}
        </SettingsList>
      )}
      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(o) => !o && setRevoking(undefined)}
        title={`Revoke “${revoking?.name ?? ''}”?`}
        description="Anything using this token stops working immediately. This cannot be undone."
        confirmLabel="Revoke token"
        tone="danger"
        onConfirm={() => (revoking ? revoke.mutateAsync(revoking.id) : undefined)}
      />
    </SettingsSection>
  )
}
