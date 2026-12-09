import * as React from 'react'
import { ShieldCheck, Eye } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { ApiError } from '@/lib/api/client'
import { qk } from '@/lib/api/queries'
import { useOrbitMutation } from '@/lib/mutation'
import { useSession } from '@/lib/session'
import { cn } from '@/lib/utils'
import { createAssistantToken } from './api'
import { PRESETS, type TokenPreset } from './snippets'

export interface IssuedToken {
  name: string
  token: string
}

const ICONS = { full: ShieldCheck, read: Eye }

/** CreateAssistantDialog makes a token through the regular token API; re-authentication works as on the tokens page. */
export function CreateAssistantDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; onCreated: (t: IssuedToken) => void }) {
  const { data: s } = useSession()
  const mine = new Set<string>(s?.permissions ?? [])
  const allowed = (p: TokenPreset) => p.grants.every((g) => mine.has(g))
  const [name, setName] = React.useState('claude')
  const [preset, setPreset] = React.useState<TokenPreset['id']>('full')
  const [err, setErr] = React.useState<{ name?: string; form?: string }>({})
  const create = useOrbitMutation({
    mutationFn: (v: { name: string; grants: string[] }) => createAssistantToken(v.name, v.grants),
    reauth: true,
    silentErrors: true,
    invalidate: [qk.tokens],
    success: 'Token created.',
  })

  // A preset the user lacks the permission for cannot be chosen; fall back to the first they can.
  React.useEffect(() => {
    const cur = PRESETS.find((p) => p.id === preset)
    if (cur && !allowed(cur)) {
      const first = PRESETS.find(allowed)
      if (first) setPreset(first.id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- allowed() reads the session
  }, [s, preset])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return setErr({ name: 'Enter a name, such as claude or my-laptop' })
    const p = PRESETS.find((x) => x.id === preset)!
    setErr({})
    try {
      const d = await create.mutateAsync({ name: trimmed, grants: p.grants })
      onCreated({ name: trimmed, token: d.token })
    } catch (e2) {
      setErr(e2 instanceof ApiError ? { name: e2.fieldErrors().name, form: e2.message } : { form: 'Could not create the token.' })
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Create a token for an assistant" description="The token is shown once. It never has more permissions than you do, and you can revoke it at any time." size="md">
        <form onSubmit={submit} className="flex flex-col gap-5" noValidate>
          <Field label="Name" required error={err.name}>
            {(p) => <Input {...p} autoFocus placeholder="claude" value={name} onChange={(e) => setName(e.target.value)} inputSize="lg" />}
          </Field>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-meta text-secondary">Access</legend>
            {PRESETS.map((p) => {
              const Icon = ICONS[p.id]
              const ok = allowed(p)
              return (
                <label
                  key={p.id}
                  className={cn(
                    'flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-default bg-surface p-3 transition-colors duration-150 ease-orbit hover:border-strong',
                    'has-[input:checked]:border-accent has-[input:checked]:bg-accent-soft has-[input:focus-visible]:ring-[3px] has-[input:focus-visible]:ring-accent/25',
                    !ok && 'cursor-not-allowed opacity-50 hover:border-default',
                  )}
                >
                  <input type="radio" name="preset" value={p.id} checked={preset === p.id} disabled={!ok} onChange={() => setPreset(p.id)} className="sr-only" />
                  <Icon className="mt-0.5 size-4 shrink-0 text-secondary" strokeWidth={1.75} aria-hidden="true" />
                  <span className="min-w-0 text-[13px] leading-5">
                    <span className="block font-medium text-primary">{p.label}</span>
                    <span className="block text-muted">{p.description}</span>
                    <code className="mt-1 block font-mono text-micro text-secondary">{p.grants.join(' · ')}</code>
                  </span>
                </label>
              )
            })}
          </fieldset>
          {err.form && (
            <p role="alert" className="text-[13px] text-urgent-fg">
              {err.form}
            </p>
          )}
          <DialogFooter className="mt-1">
            <Button size="lg" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button size="lg" type="submit" variant="primary" disabled={create.isPending}>
              {create.isPending ? 'Creating…' : 'Create token'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
