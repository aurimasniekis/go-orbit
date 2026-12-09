import * as React from 'react'
import { Copy, Download, Smartphone } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { api, ApiError } from '@/lib/api/client'
import type { TOTPEnrollment as Enrollment } from '@/lib/api/types'
import { announce } from '@/lib/announce'

/** TOTPEnrollment walks through adding an authenticator and shows recovery codes once. */
export function TOTPEnrollment({ onDone, autoStart = false }: { onDone: () => void | Promise<void>; autoStart?: boolean }) {
  const [secret, setSecret] = React.useState<Enrollment>()
  const [code, setCode] = React.useState('')
  const [codes, setCodes] = React.useState<string[]>()
  const [error, setError] = React.useState<string>()
  const [busy, setBusy] = React.useState(false)

  const start = React.useCallback(async () => {
    setBusy(true)
    setError(undefined)
    try {
      setSecret(await api<Enrollment>('/auth/totp/enroll', { method: 'POST' }))
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not start enrolment.')
    } finally {
      setBusy(false)
    }
  }, [])
  React.useEffect(() => {
    if (autoStart) void start()
  }, [autoStart, start])

  const confirm = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(undefined)
    try {
      const r = await api<{ recovery_codes: string[] }>('/auth/totp/confirm', { method: 'POST', body: { code: code.replace(/\s/g, '') } })
      setCodes(r.recovery_codes)
      announce('Authenticator enabled. Save your recovery codes now.', 'success')
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Verification failed.')
    } finally {
      setBusy(false)
    }
  }

  if (codes) return <RecoveryCodes codes={codes} onDone={onDone} />
  if (!secret)
    return (
      <div className="flex flex-col gap-3">
        {error && (
          <p role="alert" className="text-[13px] text-urgent-fg">
            {error}
          </p>
        )}
        <Button variant="primary" onClick={start} disabled={busy} className="self-start max-sm:w-full">
          <Smartphone aria-hidden="true" />
          {busy ? 'Starting…' : 'Set up authenticator app'}
        </Button>
      </div>
    )
  const grouped = secret.secret.replace(/(.{4})/g, '$1 ').trim()
  return (
    <form onSubmit={confirm} className="flex flex-col gap-4">
      <ol className="flex flex-col gap-3 text-[13px] leading-5 text-secondary">
        <li className="flex gap-3">
          <Step n={1} />
          <span>
            In your authenticator app, add an account with this setup key, or{' '}
            <a href={secret.otpauth_url} className="text-accent-fg underline-offset-4 hover:underline">
              open it in an app on this device
            </a>
            .
          </span>
        </li>
      </ol>
      <div className="flex items-center gap-2 rounded-md border border-default bg-canvas py-1 pr-1 pl-3">
        <code className="min-w-0 flex-1 font-mono text-[13px] tracking-wide break-all text-primary" aria-label="Setup key">
          {grouped}
        </code>
        <IconButton label="Copy setup key" icon={<Copy />} size="icon-sm" onClick={() => navigator.clipboard?.writeText(secret.secret).then(() => announce('Setup key copied'))} />
      </div>
      <div className="flex gap-3 text-[13px] leading-5 text-secondary">
        <Step n={2} />
        <span>Enter the 6-digit code the app shows.</span>
      </div>
      <Field label="Code from the app" error={error}>
        {(p) => <Input {...p} inputMode="numeric" autoComplete="one-time-code" placeholder="123 456" className="font-mono tracking-widest" value={code} onChange={(e) => setCode(e.target.value)} />}
      </Field>
      <Button type="submit" variant="primary" disabled={busy || code.replace(/\s/g, '').length < 6} className="self-start max-sm:w-full">
        {busy ? 'Verifying…' : 'Verify and enable'}
      </Button>
    </form>
  )
}

function Step({ n }: { n: number }) {
  return (
    <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-soft font-mono text-micro text-accent-fg">
      {n}
    </span>
  )
}

export function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void | Promise<void> }) {
  const [saved, setSaved] = React.useState(false)
  const download = () => {
    const blob = new Blob([`Orbit recovery codes\n\n${codes.join('\n')}\n`], { type: 'text/plain' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'orbit-recovery-codes.txt'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[13px] leading-5 text-secondary">
        These recovery codes are shown <strong className="font-semibold text-primary">only once</strong>. Each signs you in once if you lose your authenticator.
      </p>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-lg border border-subtle bg-canvas p-4 font-mono text-[13px] text-primary" aria-label="Recovery codes">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => navigator.clipboard?.writeText(codes.join('\n')).then(() => announce('Recovery codes copied'))}>
          <Copy aria-hidden="true" /> Copy
        </Button>
        <Button onClick={download}>
          <Download aria-hidden="true" /> Download
        </Button>
      </div>
      <div className="flex items-center gap-2.5 text-[13px] text-secondary">
        <Checkbox id="codes-saved" checked={saved} onCheckedChange={(v) => setSaved(v === true)} />
        <label htmlFor="codes-saved">I have saved these codes somewhere safe</label>
      </div>
      <Button variant="primary" disabled={!saved} onClick={() => onDone()} className="self-start max-sm:w-full">
        Continue
      </Button>
    </div>
  )
}
