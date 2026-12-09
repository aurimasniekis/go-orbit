import * as React from 'react'
import { useSelector } from '@tanstack/react-store'
import { ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { api, ApiError } from '@/lib/api/client'
import { reauthStore, settleReauth } from './reauth'

/** ReauthDialog asks for the password (or an authenticator code) before sensitive changes. Mounted once in the app layout. */
export function ReauthDialog({ hasPassword }: { hasPassword: boolean }) {
  const pending = useSelector(reauthStore, (s) => s.pending)
  const [secret, setSecret] = React.useState('')
  const [error, setError] = React.useState<string>()
  const [busy, setBusy] = React.useState(false)
  const close = (ok: boolean) => {
    settleReauth(ok)
    setSecret('')
    setError(undefined)
  }
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    try {
      await api('/auth/reauth', { method: 'POST', body: hasPassword ? { password: secret } : { code: secret } })
      close(true)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not confirm. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={!!pending} onOpenChange={(o) => !o && close(false)}>
      <DialogContent title="Confirm it's you" description="This changes credentials, tokens or users, so Orbit needs a recent sign-in." size="sm">
        <form onSubmit={submit}>
          <div className="mb-4 flex items-center gap-3 rounded-lg border border-subtle bg-canvas px-3 py-2.5 text-[13px] text-secondary">
            <ShieldCheck className="size-4 shrink-0 text-accent-fg" aria-hidden="true" strokeWidth={1.75} />
            You stay signed in; this only confirms the next few minutes.
          </div>
          <Field label={hasPassword ? 'Password' : 'Authenticator code'} error={error}>
            {(p) => (
              <Input
                {...p}
                autoFocus
                type={hasPassword ? 'password' : 'text'}
                inputMode={hasPassword ? undefined : 'numeric'}
                autoComplete={hasPassword ? 'current-password' : 'one-time-code'}
                value={secret}
                onChange={(e) => setSecret(e.target.value)}
              />
            )}
          </Field>
          <DialogFooter>
            <Button onClick={() => close(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={busy || !secret}>
              {busy ? 'Confirming…' : 'Confirm'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
