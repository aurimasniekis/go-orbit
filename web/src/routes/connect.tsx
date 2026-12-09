import * as React from 'react'
import { createFileRoute, redirect } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, Check, ExternalLink, ShieldAlert, ShieldCheck } from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { ErrorState, Skeleton, Spinner } from '@/components/ui/feedback'
import { Label } from '@/components/ui/label'
import { ReauthDialog } from '@/features/auth/ReauthDialog'
import { withReauth } from '@/features/auth/reauth'
import { api, ApiError } from '@/lib/api/client'
import { initialSelection, redirectTarget, type OAuthConsent } from '@/lib/connect'
import { sessionQuery, useSession } from '@/lib/session'

export const Route = createFileRoute('/connect')({
  validateSearch: (s: Record<string, unknown>): { request?: string } => ({ request: typeof s.request === 'string' ? s.request : undefined }),
  // Deciding needs a signed-in user: go through sign-in and come back here.
  beforeLoad: async ({ context, location }) => {
    const s = await context.queryClient.ensureQueryData(sessionQuery)
    if (!s.authenticated || s.limit) {
      throw redirect({ to: '/sign-in', search: { next: location.href, error: undefined } })
    }
  },
  component: Connect,
})

function Shell({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  React.useEffect(() => {
    document.title = 'Connect an app · Orbit'
  }, [])
  return (
    <main id="main" className="relative flex min-h-dvh flex-col items-center overflow-hidden px-4 pt-[max(8vh,calc(env(safe-area-inset-top)+32px))] pb-[max(32px,env(safe-area-inset-bottom))]">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-48 left-1/2 h-[520px] w-[820px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,var(--accent-primary-bg),transparent)] opacity-90"
      />
      <div className="relative w-full max-w-[460px] min-w-0">
        <div className="mb-6 flex flex-col items-center text-center">
          <Logo variant="mark" size={44} title="Orbit" />
          <h1 className="mt-5 text-title break-words text-primary">{title}</h1>
          {subtitle && <p className="mt-1.5 max-w-[360px] text-[14px] leading-[22px] break-words text-muted">{subtitle}</p>}
        </div>
        {children}
      </div>
    </main>
  )
}

function Gone({ title, message }: { title: string; message: string }) {
  return (
    <Shell title={title}>
      <div role="alert" className="rounded-xl border border-subtle bg-surface p-5 text-[14px] leading-[22px] text-secondary shadow-card">
        {message}
      </div>
    </Shell>
  )
}

function Connect() {
  const { request } = Route.useSearch()
  const q = useQuery({
    queryKey: ['oauth-request', request],
    enabled: !!request,
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    queryFn: () => api<OAuthConsent>(`/oauth/requests/${encodeURIComponent(request!)}`),
  })
  if (!request) return <Gone title="Nothing to connect" message="This page opens from an app that wants to connect to Orbit. Start the connection again from the app." />
  if (q.isPending) {
    return (
      <Shell title="Connect an app">
        <div className="rounded-xl border border-subtle bg-surface p-5 shadow-card" aria-busy="true">
          <Skeleton className="h-5 w-2/3" />
          <Skeleton className="mt-3 h-4 w-full" />
          <Skeleton className="mt-6 h-24 w-full" />
        </div>
      </Shell>
    )
  }
  if (q.error instanceof ApiError && q.error.code === 'oauth_disabled') {
    return <Gone title="Connecting apps is turned off" message="An administrator has not enabled OAuth for apps on this server." />
  }
  // 410: expired, decided or another browser's; 404: an id that was never issued.
  if (q.error instanceof ApiError && (q.error.status === 410 || q.error.status === 404)) {
    return <Gone title="This request has expired" message="The connection request ran out of time, was already decided, or was started in a different browser. Start again from the app." />
  }
  if (q.error instanceof ApiError && q.error.status === 403) {
    return <Gone title="Your account cannot connect apps" message="Connecting an app needs permission to manage access tokens. Ask an administrator." />
  }
  if (q.isError) {
    return (
      <Shell title="Connect an app">
        <ErrorState title="Could not load the request" error={q.error} onRetry={() => void q.refetch()} />
      </Shell>
    )
  }
  return <Consent consent={q.data} id={request} />
}

function Consent({ consent: c, id }: { consent: OAuthConsent; id: string }) {
  const { data: session } = useSession()
  const [selected, setSelected] = React.useState(() => new Set(initialSelection(c)))
  const [busy, setBusy] = React.useState<'approve' | 'deny' | undefined>()
  const [error, setError] = React.useState<string>()
  const [gone, setGone] = React.useState(false)
  const base = `/oauth/requests/${encodeURIComponent(id)}`
  const who = c.client.client_name || 'An app'
  const clientHost = c.client.client_id_host

  if (gone) return <Gone title="This request has expired" message="The connection request ran out of time, was already decided, or was started in a different browser. Start again from the app." />

  const go = (to: string) => {
    const target = redirectTarget(to, c.redirect_uri)
    if (!target) {
      setBusy(undefined)
      setError('Orbit got an address it could not send you to. Start again from the app.')
      return
    }
    // A top-level navigation: the app's redirect address, not a fetch.
    window.location.assign(target)
  }
  const decide = async (kind: 'approve' | 'deny') => {
    if (busy) return
    setBusy(kind)
    setError(undefined)
    try {
      const body = kind === 'approve' ? { scopes: c.scopes.filter((s) => selected.has(s.name)).map((s) => s.name) } : undefined
      const out = await withReauth(() => api<{ redirect_to: string }>(`${base}/${kind}`, { method: 'POST', body }))
      go(out.redirect_to)
    } catch (e) {
      setBusy(undefined)
      if (e instanceof ApiError && e.status === 410) return setGone(true)
      if (e instanceof ApiError && e.code === 'reauth_required') return setError('Confirm your password or authenticator code to connect. Try again.')
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.')
    }
  }
  const toggle = (name: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (on) next.add(name)
      else next.delete(name)
      return next
    })

  const account = c.account.display_name || c.account.username
  return (
    <Shell title={`Connect ${who}?`} subtitle={`It will act as ${account} in Orbit.`}>
      <div className="min-w-0 rounded-xl border border-subtle bg-surface p-5 shadow-card sm:p-6">
        {error && (
          <p role="alert" className="mb-4 rounded-md border border-urgent/25 bg-urgent-soft px-3 py-2.5 text-[13px] leading-5 break-words text-urgent-fg">
            {error}
          </p>
        )}

        <section aria-label="Who is asking" className="flex flex-col gap-2">
          <p className="min-w-0 text-meta text-muted">The app calls itself</p>
          <p className="min-w-0 rounded-md border border-subtle bg-canvas px-2.5 py-1.5 font-mono text-[14px] leading-5 break-words text-primary">
            <span aria-hidden="true">“</span>
            {who}
            <span aria-hidden="true">”</span>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {c.client.verified ? (
              <Badge tone="accent">
                <ShieldCheck aria-hidden="true" /> Added by an administrator
              </Badge>
            ) : (
              <Badge tone="time">
                <ShieldAlert aria-hidden="true" /> Unverified app
              </Badge>
            )}
          </div>
          {clientHost && (
            <p className="text-[13px] leading-5 break-all text-secondary">
              This app is identified by <span className="font-mono font-medium text-primary">{clientHost}</span>. The name above is
              the app&apos;s own claim; check this address.
            </p>
          )}
          {!c.client.verified && <p className="text-meta text-muted">Anyone can register an app under any name. Connect it only if you started this from that app.</p>}
        </section>

        <section aria-label="Where you will be sent" className="mt-5 rounded-lg border border-subtle bg-canvas px-3 py-2.5">
          <p className="flex items-start gap-2 text-[13px] leading-5 text-secondary">
            <ExternalLink className="mt-0.5 size-4 shrink-0 text-muted" strokeWidth={1.75} aria-hidden="true" />
            <span className="min-w-0">
              After you decide, your browser goes to <span className="font-mono break-all text-primary">{c.redirect_host}</span>.
            </span>
          </p>
          {c.loopback_only && (
            <p className="mt-2 flex items-start gap-2 text-meta leading-5 text-time-fg">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span className="min-w-0">This app runs on this device (localhost). Only continue if you have just started it yourself.</span>
            </p>
          )}
        </section>

        <fieldset className="mt-5 min-w-0">
          <legend className="text-[13px] font-medium text-primary">Allow it to</legend>
          <ul className="mt-2 flex flex-col gap-1">
            {c.scopes.map((s) => {
              const on = s.available && (s.required || selected.has(s.name))
              const boxId = `scope-${s.name}`
              return (
                <li key={s.name} className="flex min-w-0 items-start gap-3 rounded-md px-1 py-2">
                  <Checkbox
                    id={boxId}
                    className="mt-0.5"
                    checked={on}
                    disabled={!s.available || s.required || !!busy}
                    onCheckedChange={(v) => toggle(s.name, v === true)}
                  />
                  <div className="min-w-0">
                    <Label htmlFor={boxId} className="block text-[14px] leading-5 break-words text-primary">
                      {s.description || s.name}
                    </Label>
                    <p className="font-mono text-micro break-all text-muted">
                      {s.name}
                      {s.required && <span className="font-sans"> · always needed</span>}
                      {!s.available && <span className="font-sans"> · your account does not have this permission</span>}
                    </p>
                  </div>
                </li>
              )
            })}
          </ul>
          {c.dropped_scopes.length > 0 && (
            <div className="mt-3 text-meta text-muted">
              <p>Not available to apps, so it will not be granted:</p>
              <ul className="mt-1 flex flex-wrap gap-1.5">
                {c.dropped_scopes.map((d) => (
                  <li key={d}>
                    <Badge className="max-w-full font-mono break-all whitespace-normal">{d}</Badge>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </fieldset>

        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button size="lg" onClick={() => void decide('deny')} aria-disabled={!!busy || undefined}>
            {busy === 'deny' && <Spinner label="Denying" />}
            Deny
          </Button>
          <Button variant="primary" size="lg" onClick={() => void decide('approve')} aria-disabled={!!busy || undefined}>
            {busy === 'approve' ? <Spinner className="text-on-accent" label="Connecting" /> : <Check aria-hidden="true" />}
            Approve
          </Button>
        </div>
        <p className="mt-3 text-center text-micro text-muted">You can disconnect an app at any time.</p>
      </div>
      <ReauthDialog hasPassword={session?.user?.password_set ?? true} />
    </Shell>
  )
}
