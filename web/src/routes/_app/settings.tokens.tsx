import * as React from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useForm } from '@tanstack/react-form'
import { Copy, KeyRound, Plus, TriangleExclamationPoint } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Meta, SettingsList, SettingsPage, SettingsRow } from '@/features/settings/SettingsPage'
import { api, ApiError } from '@/lib/api/client'
import { permissionsQuery, qk, tokensQuery } from '@/lib/api/queries'
import type { Token, TokenCreated } from '@/lib/api/types'
import { announce } from '@/lib/announce'
import { formatDate, relativeTime } from '@/lib/format'
import { useOrbitMutation } from '@/lib/mutation'
import { useSession, type Permission } from '@/lib/session'

export const Route = createFileRoute('/_app/settings/tokens')({ component: Tokens })

function Tokens() {
  const q = useQuery(tokensQuery)
  const [open, setOpen] = React.useState(false)
  const [created, setCreated] = React.useState<string>()
  const [revoking, setRevoking] = React.useState<Token>()
  const revoke = useOrbitMutation({
    mutationFn: (id: string) => api(`/tokens/${id}`, { method: 'DELETE' }),
    invalidate: [qk.tokens],
    success: 'Token revoked. It stopped working immediately.',
  })
  const createButton = (
    <Button variant="primary" onClick={() => setOpen(true)}>
      <Plus aria-hidden="true" /> Create token
    </Button>
  )
  return (
    <SettingsPage
      title="API tokens"
      description="Tokens let MCP clients, Terraform and scripts use the API without a browser. They skip two-factor prompts, so give each the fewest permissions it needs."
      // With no tokens yet the empty state carries the action; one button, not two.
      actions={q.data && q.data.length === 0 ? undefined : createButton}
    >
      {q.isPending && (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton className="h-16 rounded-lg" />
          <Skeleton className="h-16 rounded-lg" />
        </div>
      )}
      {q.isError && <ErrorState title="Could not load tokens" error={q.error} onRetry={() => void q.refetch()} />}
      {q.data && q.data.length === 0 && (
        <div className="rounded-lg border border-dashed border-default">
          <EmptyState icon={KeyRound} title="No tokens yet." description="Create one to connect your AI assistant over MCP or manage Orbit with Terraform." action={createButton} />
        </div>
      )}
      {q.data && q.data.length > 0 && (
        <SettingsList label="API tokens">
          {q.data.map((t) => (
            <SettingsRow key={t.id}>
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-md bg-elevated text-secondary">
                  <KeyRound className="size-4" strokeWidth={1.75} aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-item text-primary">
                    <span className="truncate">{t.name}</span>
                    <code className="rounded-xs bg-elevated px-1.5 py-px font-mono text-micro text-secondary">
                      {t.prefix}…{t.last4}
                    </code>
                  </p>
                  <Meta items={[t.last_used_at ? `Used ${relativeTime(t.last_used_at)}` : 'Never used', t.expires_at ? `Expires ${formatDate(t.expires_at)}` : 'No expiry', `Created ${formatDate(t.created_at)}`]} />
                  <div className="mt-2 flex flex-wrap gap-1">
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
                </div>
              </div>
              <Button size="sm" variant="danger" onClick={() => setRevoking(t)} aria-label={`Revoke token ${t.name}`} className="self-start sm:self-center">
                Revoke
              </Button>
            </SettingsRow>
          ))}
        </SettingsList>
      )}
      <CreateTokenDialog
        open={open}
        onOpenChange={setOpen}
        onCreated={(tok) => {
          setOpen(false)
          setCreated(tok)
        }}
      />
      <ConfirmDialog
        open={!!revoking}
        onOpenChange={(o) => !o && setRevoking(undefined)}
        title={`Revoke “${revoking?.name ?? ''}”?`}
        description="Anything using this token stops working immediately. This cannot be undone."
        confirmLabel="Revoke token"
        tone="danger"
        onConfirm={() => (revoking ? revoke.mutateAsync(revoking.id) : undefined)}
      />
      <Dialog open={!!created} onOpenChange={(o) => !o && setCreated(undefined)}>
        <DialogContent title="Copy your new token" description="This is the only time the token is shown. Store it in a password manager or your client’s configuration.">
          <code className="block rounded-md border border-default bg-canvas p-3 font-mono text-[13px] break-all text-primary" aria-label="New API token">
            {created}
          </code>
          <DialogFooter>
            <Button onClick={() => navigator.clipboard?.writeText(created ?? '').then(() => announce('Token copied'))}>
              <Copy aria-hidden="true" /> Copy
            </Button>
            <Button variant="primary" onClick={() => setCreated(undefined)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsPage>
  )
}

const ROOT_REQUIRES: Permission[] = ['users.manage', 'tokens.manage', 'items.write']

function CreateTokenDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: (t: string) => void }) {
  const { data: s } = useSession()
  const perms = useQuery({ ...permissionsQuery, enabled: open })
  const mine = new Set<string>(s?.permissions ?? [])
  const [serverErr, setServerErr] = React.useState<Record<string, string>>({})
  const create = useOrbitMutation({
    mutationFn: (body: object) => api<TokenCreated>('/tokens', { method: 'POST', body }),
    reauth: true,
    silentErrors: true,
    invalidate: [qk.tokens],
    success: 'Token created.',
    onSuccess: (d) => onCreated(d.token),
  })
  const form = useForm({
    defaultValues: { name: '', grants: ['items.read'] as string[], root: false, expiresDays: '' },
    onSubmit: async ({ value }) => {
      setServerErr({})
      const body: Record<string, unknown> = { name: value.name.trim(), root: value.root }
      if (!value.root) body.grants = value.grants
      if (value.expiresDays) body.expires_at = new Date(Date.now() + Number(value.expiresDays) * 86_400_000).toISOString()
      try {
        await create.mutateAsync(body)
        form.reset()
      } catch (e) {
        setServerErr(e instanceof ApiError ? { ...e.fieldErrors(), _: e.message } : { _: 'Could not create the token.' })
      }
    },
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Create API token" description="The token acts as you, limited to the permissions you choose. It never exceeds your own." size="lg">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void form.handleSubmit()
          }}
          className="flex flex-col gap-5"
        >
          <form.Field name="name" validators={{ onChange: ({ value }) => (value.trim() ? undefined : 'Enter a name, such as claude or terraform') }}>
            {(f) => (
              <Field label="Name" required error={(f.state.meta.isTouched ? (f.state.meta.errors[0] as string | undefined) : undefined) ?? serverErr.name}>
                {(p) => <Input {...p} autoFocus placeholder="claude-desktop" value={f.state.value} onBlur={f.handleBlur} onChange={(e) => f.handleChange(e.target.value)} />}
              </Field>
            )}
          </form.Field>
          <form.Subscribe selector={(st) => st.values.root}>
            {(root) =>
              !root && (
                <form.Field name="grants">
                  {(f) => (
                    <fieldset className="flex flex-col gap-1">
                      <legend className="mb-2 text-meta text-secondary">Permissions</legend>
                      <div className="divide-y divide-subtle rounded-md border border-subtle">
                        {perms.data?.map((p) => (
                          <div key={p.name} className="flex items-start gap-3 px-3 py-2.5">
                            <Checkbox
                              id={`grant-${p.name}`}
                              className="mt-0.5"
                              disabled={!mine.has(p.name)}
                              checked={f.state.value.includes(p.name)}
                              onCheckedChange={(v) => f.handleChange(v ? [...f.state.value, p.name] : f.state.value.filter((x) => x !== p.name))}
                            />
                            <label htmlFor={`grant-${p.name}`} className="min-w-0 text-[13px] leading-5">
                              <code className="font-mono text-primary">{p.name}</code>
                              <span className="block text-muted">{p.description}</span>
                            </label>
                          </div>
                        ))}
                        {perms.isPending && <Skeleton className="m-3 h-24" />}
                      </div>
                      {serverErr.grants && <p className="text-meta font-normal text-urgent-fg">{serverErr.grants}</p>}
                    </fieldset>
                  )}
                </form.Field>
              )
            }
          </form.Subscribe>
          <form.Field name="root">
            {(f) => (
              <div className="flex items-start gap-3 rounded-md border border-urgent/25 bg-urgent-soft p-3">
                <Checkbox id="token-root" checked={f.state.value} onCheckedChange={(v) => f.handleChange(v === true)} disabled={!ROOT_REQUIRES.every((p) => mine.has(p))} className="mt-0.5" />
                <label htmlFor="token-root" className="text-[13px] leading-5 text-secondary">
                  <span className="font-medium text-urgent-fg">Root token</span> — every administrative permission: manage users and tokens, change all data and settings. Use only for full Terraform management.
                </label>
              </div>
            )}
          </form.Field>
          <form.Field name="expiresDays">
            {(f) => (
              <Field label="Expires after (days)" hint="Leave empty for a token that does not expire. Rotate long-lived tokens now and then.">
                {(p) => <Input {...p} type="number" min={1} inputMode="numeric" value={f.state.value} onChange={(e) => f.handleChange(e.target.value)} className="max-w-36" />}
              </Field>
            )}
          </form.Field>
          {serverErr._ && (
            <p role="alert" className="text-[13px] text-urgent-fg">
              {serverErr._}
            </p>
          )}
          <DialogFooter className="mt-1">
            <Button onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={create.isPending}>
              {create.isPending ? 'Creating…' : 'Create token'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
