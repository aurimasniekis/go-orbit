import * as React from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { Lock, Plus } from 'lucide-react'
import { Avatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback'
import { Field } from '@/components/ui/field'
import { Input, NativeSelect } from '@/components/ui/input'
import { Meta, SettingsList, SettingsPage, SettingsRow } from '@/features/settings/SettingsPage'
import { api, ApiError } from '@/lib/api/client'
import { qk, usersQuery } from '@/lib/api/queries'
import type { User } from '@/lib/api/types'
import { formatDate } from '@/lib/format'
import { useOrbitMutation } from '@/lib/mutation'
import { can, useSession } from '@/lib/session'

export const Route = createFileRoute('/_app/settings/users')({ component: Users })

function Users() {
  const { data: s } = useSession()
  const allowed = can(s, 'users.manage')
  const q = useQuery({ ...usersQuery, enabled: allowed })
  const [open, setOpen] = React.useState(false)
  const update = useOrbitMutation({
    mutationFn: (v: { u: User; body: object }) => api(`/users/${v.u.id}`, { method: 'PATCH', body: v.body, ifMatch: `"r${v.u.revision}"` }),
    reauth: true,
    invalidate: [qk.users],
    success: (_, v) => `Updated ${v.u.username}.`,
  })
  if (!allowed)
    return (
      <SettingsPage title="Users">
        <EmptyState icon={Lock} title="Only administrators can manage users." />
      </SettingsPage>
    )
  return (
    <SettingsPage
      title="Users"
      description="Everyone in your household who can sign in. Admins can change everything; members capture and manage their own items."
      actions={
        <Button variant="primary" onClick={() => setOpen(true)}>
          <Plus aria-hidden="true" /> Add user
        </Button>
      }
    >
      {q.isPending && <Skeleton className="h-16 rounded-lg" />}
      {q.isError && <ErrorState title="Could not load users" error={q.error} onRetry={() => void q.refetch()} />}
      {q.data && (
        <SettingsList label="Users">
          {q.data.map((u) => {
            const self = u.id === s?.user?.id
            return (
              <SettingsRow key={u.id}>
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <Avatar name={u.display_name || u.username} size="lg" />
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-item text-primary">
                      <span className="truncate">{u.display_name || u.username}</span>
                      {self && <Badge tone="accent">You</Badge>}
                      {u.disabled && <Badge tone="urgent">Disabled</Badge>}
                    </p>
                    <Meta items={[<span className="font-mono">@{u.username}</span>, u.totp_enabled ? 'Two-factor on' : 'Two-factor off', `Added ${formatDate(u.created_at)}`]} />
                  </div>
                </div>
                <div className="flex items-center gap-2 max-sm:pl-12">
                  <NativeSelect
                    aria-label={`Role for ${u.username}`}
                    value={u.role}
                    className="w-28"
                    disabled={update.isPending || self}
                    onChange={(e) => update.mutate({ u, body: { role: e.target.value } })}
                  >
                    <option value="admin">Admin</option>
                    <option value="member">Member</option>
                  </NativeSelect>
                  {!self && (
                    <Button size="sm" variant={u.disabled ? 'secondary' : 'danger'} onClick={() => update.mutate({ u, body: { disabled: !u.disabled } })} aria-label={`${u.disabled ? 'Enable' : 'Disable'} ${u.username}`}>
                      {u.disabled ? 'Enable' : 'Disable'}
                    </Button>
                  )}
                </div>
              </SettingsRow>
            )
          })}
        </SettingsList>
      )}
      <AddUser open={open} onOpenChange={setOpen} />
    </SettingsPage>
  )
}

const blank = { username: '', display_name: '', role: 'member', password: '' }

function AddUser({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [v, setV] = React.useState(blank)
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const m = useOrbitMutation({
    mutationFn: () => api('/users', { method: 'POST', body: { ...v, password: v.password || undefined } }),
    reauth: true,
    silentErrors: true,
    invalidate: [qk.users],
    success: 'User added.',
    onSuccess: () => {
      onOpenChange(false)
      setV(blank)
    },
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Add user" description="Leave the password empty for someone who signs in only with single sign-on.">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            setErrors({})
            m.mutate(undefined, { onError: (err) => setErrors(err instanceof ApiError ? { ...err.fieldErrors(), _: err.message } : { _: 'Could not add the user.' }) })
          }}
        >
          <Field label="Username" required error={errors.username}>
            {(p) => <Input {...p} autoFocus autoComplete="off" autoCapitalize="none" value={v.username} onChange={(e) => setV({ ...v, username: e.target.value })} />}
          </Field>
          <Field label="Display name" error={errors.display_name}>
            {(p) => <Input {...p} value={v.display_name} onChange={(e) => setV({ ...v, display_name: e.target.value })} />}
          </Field>
          <Field label="Role" error={errors.role}>
            {(p) => (
              <NativeSelect {...p} value={v.role} onChange={(e) => setV({ ...v, role: e.target.value })}>
                <option value="member">Member — captures and manages items</option>
                <option value="admin">Admin — full access</option>
              </NativeSelect>
            )}
          </Field>
          <Field label="Initial password" error={errors.password}>
            {(p) => <Input {...p} type="password" autoComplete="new-password" value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} />}
          </Field>
          {errors._ && !Object.keys(errors).some((k) => k !== '_') && (
            <p role="alert" className="text-[13px] text-urgent-fg">
              {errors._}
            </p>
          )}
          <DialogFooter className="mt-2">
            <Button onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={m.isPending || !v.username}>
              {m.isPending ? 'Adding…' : 'Add user'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
