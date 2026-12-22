import * as React from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { KeyRound, Laptop, LinkIcon, LogOut, ShieldCheck, Smartphone } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { ErrorState, Skeleton } from '@/components/ui/feedback'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { RecoveryCodes, TOTPEnrollment } from '@/features/auth/TOTPEnrollment'
import { Meta, SettingsList, SettingsPage, SettingsRow, SettingsSection } from '@/features/settings/SettingsPage'
import { api, ApiError } from '@/lib/api/client'
import { authSessionsQuery, oidcLinksQuery, qk } from '@/lib/api/queries'
import type { AuthSession } from '@/lib/api/types'
import { announce } from '@/lib/announce'
import { clientName, formatDateTime, relativeTime } from '@/lib/format'
import { useOrbitMutation } from '@/lib/mutation'
import { useSession } from '@/lib/session'

export const Route = createFileRoute('/_app/settings/security')({
  validateSearch: (s: Record<string, unknown>): { linked?: number; link_error?: string } => ({
    linked: s.linked ? 1 : undefined,
    link_error: typeof s.link_error === 'string' ? s.link_error : undefined,
  }),
  component: Security,
})

function Security() {
  const { data: s } = useSession()
  const { linked, link_error } = Route.useSearch()
  React.useEffect(() => {
    if (linked) announce('Single sign-on account linked.', 'success')
    if (link_error)
      announce(link_error === 'session' ? 'The account was not linked: you signed in as someone else in the meantime. Start again.' : 'That single sign-on account is already linked to another user.', 'error')
  }, [linked, link_error])
  return (
    <SettingsPage title="Security" description="Your password, authenticator app, active sessions and single sign-on.">
      <SettingsSection title="Password" description="Changing your password signs out your other sessions.">
        <ChangePassword minBytes={s?.auth_config.password_min_bytes ?? 12} hasPassword={s?.user?.password_set ?? true} />
      </SettingsSection>
      <SettingsSection title="Two-factor authentication" description="An authenticator app adds a 6-digit code to password sign-in.">
        <TwoFactor enabled={!!s?.user?.totp_enabled} required={!!s?.auth_config.require_totp} />
      </SettingsSection>
      <SettingsSection title="Active sessions" description="Ending a session signs that browser out on its next request." bare>
        <Sessions />
      </SettingsSection>
      {s?.auth_config.oidc_enabled && (
        <SettingsSection
          title="Single sign-on"
          description={`Link your ${s.auth_config.oidc_display_name || 'identity provider'} account to sign in with it. Linking does not turn off password sign-in.`}
        >
          <OIDCLinks />
        </SettingsSection>
      )}
    </SettingsPage>
  )
}

function ChangePassword({ minBytes, hasPassword }: { minBytes: number; hasPassword: boolean }) {
  const username = useSession().data?.user?.username ?? ''
  const [current, setCurrent] = React.useState('')
  const [next, setNext] = React.useState('')
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const m = useOrbitMutation({
    mutationFn: () => api('/auth/password', { method: 'POST', body: { current_password: hasPassword ? current : undefined, new_password: next } }),
    success: 'Password changed. Other sessions were signed out.',
    invalidate: [qk.authSessions, qk.session],
    silentErrors: true,
    reauth: !hasPassword,
    onSuccess: () => {
      setCurrent('')
      setNext('')
      setErrors({})
    },
  })
  return (
    <form
      className="grid max-w-md gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        m.mutate(undefined, {
          onError: (err) => setErrors(err instanceof ApiError ? { ...err.fieldErrors(), _: err.fields.length ? '' : err.message } : { _: 'Could not change the password.' }),
        })
      }}
    >
      {/* Lets password managers attach the new password to the right account. */}
      <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
      {hasPassword && (
        <Field label="Current password" error={errors.current_password}>
          {(p) => <Input {...p} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />}
        </Field>
      )}
      <Field label="New password" error={errors.new_password} hint={`At least ${minBytes} characters. A long passphrase is best.`}>
        {(p) => <Input {...p} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />}
      </Field>
      {errors._ && (
        <p role="alert" className="text-[13px] text-urgent-fg">
          {errors._}
        </p>
      )}
      <div>
        <Button type="submit" variant="primary" disabled={m.isPending || !next || (hasPassword && !current)} className="max-sm:w-full">
          {m.isPending ? 'Saving…' : hasPassword ? 'Change password' : 'Set password'}
        </Button>
      </div>
    </form>
  )
}

function TwoFactor({ enabled, required }: { enabled: boolean; required: boolean }) {
  const [enrolling, setEnrolling] = React.useState(false)
  const [codes, setCodes] = React.useState<string[]>()
  const [confirmOff, setConfirmOff] = React.useState(false)
  const disable = useOrbitMutation({ mutationFn: () => api('/auth/totp', { method: 'DELETE' }), reauth: true, invalidate: [qk.session], success: 'Authenticator turned off.' })
  const regen = useOrbitMutation({
    mutationFn: () => api<{ recovery_codes: string[] }>('/auth/recovery-codes', { method: 'POST' }),
    reauth: true,
    onSuccess: (d) => setCodes(d.recovery_codes),
  })
  if (codes) return <RecoveryCodes codes={codes} onDone={() => setCodes(undefined)} />
  if (!enabled) {
    if (enrolling) return <TOTPEnrollment autoStart onDone={() => window.location.reload()} />
    return (
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <StatusLine icon={Smartphone} tone="time" title="Not set up" text="Anyone with your password can sign in." />
        <Button variant="primary" onClick={() => setEnrolling(true)} className="sm:ml-auto">
          Set up authenticator
        </Button>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
      <StatusLine icon={ShieldCheck} tone="location" title="Enabled" text={required ? 'Required for every account on this server.' : 'Sign-in asks for a code from your app.'} />
      <div className="flex flex-wrap gap-2 sm:ml-auto">
        <Button onClick={() => regen.mutate()} disabled={regen.isPending}>
          New recovery codes
        </Button>
        {!required && (
          <Button variant="danger" onClick={() => setConfirmOff(true)} disabled={disable.isPending}>
            Turn off
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={confirmOff}
        onOpenChange={setConfirmOff}
        title="Turn off two-factor authentication?"
        description="Your password alone will be enough to sign in. Existing recovery codes stop working."
        confirmLabel="Turn off"
        tone="danger"
        onConfirm={() => disable.mutateAsync()}
      />
    </div>
  )
}

function StatusLine({ icon: Icon, tone, title, text }: { icon: typeof ShieldCheck; tone: 'location' | 'time'; title: string; text: string }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <span className={tone === 'location' ? 'flex size-9 shrink-0 items-center justify-center rounded-md bg-location-soft text-location-fg' : 'flex size-9 shrink-0 items-center justify-center rounded-md bg-time-soft text-time-fg'}>
        <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <p className="text-item text-primary">{title}</p>
        <p className="text-[13px] leading-5 text-muted">{text}</p>
      </div>
    </div>
  )
}

function deviceIcon(ua?: string) {
  return ua && /iPhone|Android|Mobile/i.test(ua) ? Smartphone : Laptop
}

const methodLabel: Record<AuthSession['method'], string> = { password: 'Password', oidc: 'Single sign-on', break_glass: 'Break-glass' }

function Sessions() {
  const q = useQuery(authSessionsQuery)
  const revoke = useOrbitMutation({ mutationFn: (id: string) => api(`/auth/sessions/${id}`, { method: 'DELETE' }), invalidate: [qk.authSessions], success: 'Session ended.' })
  if (q.isPending)
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        <Skeleton className="h-16 rounded-lg" />
        <Skeleton className="h-16 rounded-lg" />
      </div>
    )
  if (q.isError) return <ErrorState title="Could not load sessions" error={q.error} onRetry={() => void q.refetch()} className="py-8" />
  const items = [...q.data].sort((a, b) => Number(b.current) - Number(a.current) || b.last_seen_at.localeCompare(a.last_seen_at))
  return (
    <SettingsList label="Session list">
      {items.map((s) => {
        const Icon = deviceIcon(s.user_agent)
        return (
          <SettingsRow key={s.id}>
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-elevated text-secondary">
                <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-item text-primary">
                  <span className="truncate" title={s.user_agent}>
                    {clientName(s.user_agent)}
                  </span>
                  {s.current && <Badge tone="accent">This session</Badge>}
                </p>
                <Meta items={[methodLabel[s.method], s.current ? 'Active now' : `Active ${relativeTime(s.last_seen_at)}`, `Signed in ${formatDateTime(s.created_at)}`, s.ip && <span className="font-mono">{s.ip}</span>]} />
              </div>
            </div>
            {!s.current && (
              <Button size="sm" onClick={() => revoke.mutate(s.id)} disabled={revoke.isPending} aria-label={`End session: ${clientName(s.user_agent)}, signed in ${formatDateTime(s.created_at)}`} className="self-start sm:self-center">
                <LogOut aria-hidden="true" /> End
              </Button>
            )}
          </SettingsRow>
        )
      })}
    </SettingsList>
  )
}

function OIDCLinks() {
  const q = useQuery(oidcLinksQuery)
  const unlink = useOrbitMutation({ mutationFn: (id: string) => api(`/auth/oidc/links/${id}`, { method: 'DELETE' }), reauth: true, invalidate: [qk.oidcLinks], success: 'Single sign-on account unlinked.' })
  return (
    <div className="flex flex-col gap-4">
      {q.data?.length ? (
        <ul className="flex flex-col gap-2">
          {q.data.map((l) => (
            <li key={l.id} className="flex items-center gap-3">
              <KeyRound className="size-4 shrink-0 text-muted" strokeWidth={1.75} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-[13px] text-primary">
                {l.email ?? 'Linked identity'} <span className="text-muted">· {l.issuer}</span>
              </span>
              <Button size="sm" onClick={() => unlink.mutate(l.id)} aria-label={`Unlink ${l.email ?? l.issuer}`}>
                Unlink
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-muted">No linked accounts.</p>
      )}
      <div>
        <Button asChild>
          <a href="/api/v1/auth/oidc/start?purpose=link">
            <LinkIcon aria-hidden="true" /> Link an account
          </a>
        </Button>
      </div>
    </div>
  )
}
