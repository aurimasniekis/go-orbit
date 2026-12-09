import { useForm } from '@tanstack/react-form'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog'
import { Field } from '@/components/ui/field'
import { Input, NativeSelect, Textarea } from '@/components/ui/input'
import { ApiError } from '@/lib/api/client'
import { qk } from '@/lib/api/queries'
import type { OAuthClientCreated } from '@/lib/api/types'
import { useOrbitMutation } from '@/lib/mutation'
import { createClient, type NewClient } from './api'
import { redirectLines } from './model'

type Method = NewClient['token_endpoint_auth_method']

/** CreateClientDialog adds a static OAuth client (needs a recent sign-in). */
export function CreateClientDialog({ open, onOpenChange, scopes, onCreated }: { open: boolean; onOpenChange: (o: boolean) => void; scopes: string[]; onCreated: (c: OAuthClientCreated) => void }) {
  const [serverErr, setServerErr] = React.useState<Record<string, string>>({})
  const create = useOrbitMutation({
    mutationFn: createClient,
    reauth: true,
    silentErrors: true,
    forget: true,
    invalidate: [qk.oauthClients],
    success: 'Client created.',
    onSuccess: onCreated,
  })
  const form = useForm({
    defaultValues: { name: '', clientURI: '', redirects: '', method: 'none' as Method, scopes: scopes },
    onSubmit: async ({ value }) => {
      setServerErr({})
      const body: NewClient = {
        client_name: value.name.trim(),
        redirect_uris: redirectLines(value.redirects),
        scopes: value.scopes.includes('items.read') ? value.scopes : ['items.read', ...value.scopes],
        token_endpoint_auth_method: value.method,
      }
      if (value.clientURI.trim()) body.client_uri = value.clientURI.trim()
      try {
        await create.mutateAsync(body)
        form.reset()
      } catch (e) {
        setServerErr(e instanceof ApiError ? { ...e.fieldErrors(), _: e.message } : { _: 'Could not create the client.' })
      }
    },
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Add an OAuth client" description="An app you trust, shown as verified when someone connects it. People still approve every connection." size="lg">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void form.handleSubmit()
          }}
          className="flex flex-col gap-5"
        >
          <form.Field name="name" validators={{ onChange: ({ value }) => (value.trim() ? undefined : 'Enter the app’s name') }}>
            {(f) => (
              <Field label="Name" required error={(f.state.meta.isTouched ? (f.state.meta.errors[0] as string | undefined) : undefined) ?? serverErr.client_name ?? serverErr.name}>
                {(p) => <Input {...p} autoFocus placeholder="My assistant" value={f.state.value} onBlur={f.handleBlur} onChange={(e) => f.handleChange(e.target.value)} />}
              </Field>
            )}
          </form.Field>
          <form.Field name="clientURI">
            {(f) => (
              <Field label="Home page" hint="Optional. Shown as a host name on the consent page; Orbit never fetches it." error={serverErr.client_uri}>
                {(p) => <Input {...p} type="url" inputMode="url" placeholder="https://app.example.com" value={f.state.value} onChange={(e) => f.handleChange(e.target.value)} />}
              </Field>
            )}
          </form.Field>
          <form.Field name="redirects" validators={{ onChange: ({ value }) => (redirectLines(value).length ? undefined : 'Enter at least one redirect URI') }}>
            {(f) => (
              <Field
                label="Redirect URIs"
                required
                hint="One per line, matched exactly. https, or http on localhost, 127.0.0.1 or [::1]."
                error={(f.state.meta.isTouched ? (f.state.meta.errors[0] as string | undefined) : undefined) ?? serverErr.redirect_uris}
              >
                {(p) => <Textarea {...p} mono minRows={3} placeholder="https://app.example.com/oauth/callback" value={f.state.value} onBlur={f.handleBlur} onChange={(e) => f.handleChange(e.target.value)} />}
              </Field>
            )}
          </form.Field>
          <form.Field name="method">
            {(f) => (
              <Field label="Authentication" hint="A public client proves itself with PKCE alone. A confidential client also has a secret, which is shown once and cannot be changed to public later." error={serverErr.token_endpoint_auth_method}>
                {(p) => (
                  <NativeSelect {...p} value={f.state.value} onChange={(e) => f.handleChange(e.target.value as Method)}>
                    <option value="none">Public client (PKCE, no secret)</option>
                    <option value="client_secret_basic">Confidential: secret in the Authorization header</option>
                    <option value="client_secret_post">Confidential: secret in the request body</option>
                  </NativeSelect>
                )}
              </Field>
            )}
          </form.Field>
          <form.Field name="scopes">
            {(f) => (
              <fieldset className="flex flex-col gap-1">
                <legend className="mb-2 text-meta text-secondary">Permissions the app may ask for</legend>
                <div className="divide-y divide-subtle rounded-md border border-subtle">
                  {scopes.map((s) => (
                    <div key={s} className="flex items-center gap-3 px-3 py-2.5">
                      <Checkbox
                        id={`client-scope-${s}`}
                        disabled={s === 'items.read'}
                        checked={f.state.value.includes(s)}
                        onCheckedChange={(v) => f.handleChange(v ? [...f.state.value, s] : f.state.value.filter((x) => x !== s))}
                      />
                      <label htmlFor={`client-scope-${s}`} className="min-w-0 text-[13px] leading-5">
                        <code className="font-mono text-primary">{s}</code>
                        {s === 'items.read' && <span className="ml-2 text-muted">always included</span>}
                      </label>
                    </div>
                  ))}
                </div>
                {serverErr.scopes && <p className="text-meta font-normal text-urgent-fg">{serverErr.scopes}</p>}
              </fieldset>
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
              {create.isPending ? 'Adding…' : 'Add client'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
