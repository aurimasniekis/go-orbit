import * as React from 'react'
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router'
import { useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, KeyRound, ShieldCheck } from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/feedback'
import { TOTPEnrollment } from '@/features/auth/TOTPEnrollment'
import { api, ApiError, setCSRFToken } from '@/lib/api/client'
import { sessionQuery, type SessionInfo } from '@/lib/session'
import { safeNext, signInErrorText, stepFor, type SignInStep } from '@/lib/signin'

export const Route = createFileRoute('/sign-in')({
  validateSearch: (s: Record<string, unknown>): { error?: string; next?: string } => ({
    error: typeof s.error === 'string' ? s.error : undefined,
    next: typeof s.next === 'string' ? s.next : undefined,
  }),
  beforeLoad: async ({ context, search }) => {
    const s = await context.queryClient.fetchQuery(sessionQuery)
    if (stepFor(s) === 'done') throw redirect({ href: safeNext(search.next) })
  },
  component: SignIn,
})

const copy: Record<Exclude<SignInStep, 'done'>, { title: string; subtitle: string }> = {
  password: { title: 'Sign in to Orbit', subtitle: 'Welcome back.' },
  code: { title: 'Two-factor check', subtitle: 'Enter the 6-digit code from your authenticator app, or a recovery code.' },
  enroll: { title: 'Secure your account', subtitle: 'Two-factor authentication is required. Add Orbit to an authenticator app to continue.' },
}

function SignIn() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { error: errCode, next } = Route.useSearch()
  const session = qc.getQueryData<SessionInfo>(sessionQuery.queryKey)
  const cfg = session?.auth_config
  const initial = stepFor(session)
  const [step, setStep] = React.useState<Exclude<SignInStep, 'done'>>(initial === 'done' ? 'password' : initial)
  const [username, setUsername] = React.useState('')
  const [password, setPassword] = React.useState('')
  const [code, setCode] = React.useState('')
  const [fieldErr, setFieldErr] = React.useState<Record<string, string>>({})
  const [formErr, setFormErr] = React.useState<string | undefined>(signInErrorText(errCode))
  const [busy, setBusy] = React.useState(false)
  const codeRef = React.useRef<HTMLInputElement>(null)
  React.useEffect(() => {
    document.title = 'Sign in · Orbit'
  }, [])
  // Move focus to the code field when the second step replaces the password form.
  React.useEffect(() => {
    if (step === 'code') codeRef.current?.focus()
  }, [step])

  const done = async (s: SessionInfo) => {
    setCSRFToken(s.csrf_token ?? '')
    qc.setQueryData(sessionQuery.queryKey, s)
    const nextStep = stepFor(s)
    if (nextStep !== 'done') {
      setFormErr(undefined)
      return setStep(nextStep)
    }
    await qc.invalidateQueries()
    await navigate({ href: safeNext(next), replace: true })
  }

  const submitPassword = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (busy) return
    // Browser and password-manager autofill does not always fire change
    // events, so read what the fields hold now rather than trusting state.
    const fd = new FormData(e.currentTarget)
    const u = String(fd.get('username') ?? username).trim()
    const pw = String(fd.get('password') ?? password)
    setUsername(u)
    setPassword(pw)
    const missing: Record<string, string> = {}
    if (!u) missing.username = 'Enter your username'
    if (!pw) missing.password = 'Enter your password'
    setFieldErr(missing)
    setFormErr(undefined)
    if (Object.keys(missing).length) return
    setBusy(true)
    try {
      await done(await api<SessionInfo>('/auth/sign-in', { method: 'POST', body: { username: u, password: pw } }))
    } catch (err) {
      if (err instanceof ApiError) {
        setFieldErr(err.fieldErrors())
        setFormErr(err.message)
      } else setFormErr('Sign-in failed. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const submitCode = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (busy) return
    // One-time-code autofill may skip change events too: read the field.
    const c = String(new FormData(e.currentTarget).get('code') ?? code).replace(/\s/g, '')
    setCode(c)
    setFormErr(undefined)
    if (c.length < 6) {
      setFieldErr({ code: 'Enter the 6-digit code, or a recovery code' })
      return
    }
    setFieldErr({})
    setBusy(true)
    try {
      await done(await api<SessionInfo>('/auth/second-factor', { method: 'POST', body: { code: c } }))
    } catch (err) {
      setFormErr(err instanceof ApiError ? err.message : 'Verification failed.')
    } finally {
      setBusy(false)
    }
  }

  const startOver = async () => {
    try {
      await api('/auth/sign-out', { method: 'POST' })
    } catch {
      // Nothing to end; show the password step anyway.
    }
    qc.removeQueries({ queryKey: sessionQuery.queryKey })
    setCode('')
    setFormErr(undefined)
    setStep('password')
  }

  const passwordAllowed = cfg?.password_login !== false || cfg?.break_glass
  const { title, subtitle } = copy[step]

  return (
    <main id="main" className="relative flex min-h-dvh flex-col items-center overflow-hidden px-4 pt-[max(12vh,calc(env(safe-area-inset-top)+48px))] pb-[max(32px,env(safe-area-inset-bottom))]">
      {/* A faint glow behind the card; decorative. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-48 left-1/2 h-[520px] w-[820px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,var(--accent-primary-bg),transparent)] opacity-90"
      />
      <div className="relative w-full max-w-[380px]">
        <div className="mb-8 flex flex-col items-center text-center">
          <Logo variant="mark" size={44} title="Orbit" />
          <h1 className="mt-5 text-title text-primary">{title}</h1>
          <p className="mt-1.5 max-w-[320px] text-[14px] leading-[22px] text-muted">{subtitle}</p>
        </div>

        <div className="rounded-xl border border-subtle bg-surface p-5 shadow-card sm:p-6">
          {formErr && (
            <p role="alert" className="mb-4 rounded-md border border-urgent/25 bg-urgent-soft px-3 py-2.5 text-[13px] leading-5 text-urgent-fg">
              {formErr}
            </p>
          )}

          {step === 'password' && (
            <div className="flex flex-col gap-4">
              {cfg?.break_glass && (
                <p className="rounded-md border border-time/25 bg-time-soft px-3 py-2 text-meta font-normal text-time-fg">Break-glass mode: password sign-in is temporarily enabled for one administrator.</p>
              )}
              {passwordAllowed && (
                <form onSubmit={submitPassword} className="flex flex-col gap-4" noValidate>
                  <Field label="Username" error={fieldErr.username}>
                    {(p) => (
                      <Input
                        {...p}
                        name="username"
                        inputSize="lg"
                        autoFocus
                        autoComplete="username"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                      />
                    )}
                  </Field>
                  <Field label="Password" error={fieldErr.password}>
                    {(p) => <Input {...p} name="password" inputSize="lg" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
                  </Field>
                  <Button type="submit" variant="primary" size="lg" block aria-disabled={busy || undefined} className="mt-1">
                    {busy && <Spinner className="text-on-accent" label="Signing in" />}
                    {busy ? 'Signing in…' : 'Sign in'}
                  </Button>
                </form>
              )}
              {cfg?.oidc_enabled && (
                <>
                  {passwordAllowed && (
                    <div className="flex items-center gap-3 text-micro font-normal text-muted" aria-hidden="true">
                      <span className="h-px flex-1 bg-default" />
                      or
                      <span className="h-px flex-1 bg-default" />
                    </div>
                  )}
                  <Button asChild variant={passwordAllowed ? 'secondary' : 'primary'} size="lg" block>
                    <a href="/api/v1/auth/oidc/start?purpose=login">
                      <KeyRound aria-hidden="true" />
                      Continue with {cfg.oidc_display_name || 'single sign-on'}
                    </a>
                  </Button>
                </>
              )}
            </div>
          )}

          {step === 'code' && (
            <form onSubmit={submitCode} className="flex flex-col gap-4" noValidate>
              <Field label="Code" error={fieldErr.code}>
                {(p) => (
                  <Input
                    {...p}
                    ref={codeRef}
                    name="code"
                    inputSize="lg"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="123 456"
                    className="text-center font-mono text-[18px] tracking-[0.3em]"
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                )}
              </Field>
              <Button type="submit" variant="primary" size="lg" block aria-disabled={busy || undefined}>
                <ShieldCheck aria-hidden="true" />
                {busy ? 'Verifying…' : 'Verify and continue'}
              </Button>
              <Button variant="ghost" size="md" onClick={startOver} className="self-center">
                <ArrowLeft aria-hidden="true" /> Use a different account
              </Button>
            </form>
          )}

          {step === 'enroll' && (
            <TOTPEnrollment
              autoStart
              onDone={async () => {
                const s = await qc.fetchQuery({ ...sessionQuery, staleTime: 0 })
                await done(s)
              }}
            />
          )}
        </div>
      </div>
    </main>
  )
}
