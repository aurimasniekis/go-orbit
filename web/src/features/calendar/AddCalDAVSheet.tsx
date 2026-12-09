import { useQueryClient } from '@tanstack/react-query'
import { CalendarDays, Check } from 'lucide-react'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Input, NativeSelect } from '@/components/ui/input'
import { Sheet, SheetContent } from '@/components/ui/sheet'
import { announce } from '@/lib/announce'
import { ApiError, errorMessage } from '@/lib/api/client'
import { notifyKeys } from '@/features/notifications/api'
import { calendarAccountsKey, createAccount, updateAccount, type Account } from './api'
import { createPayload, emptyCalDAVForm, isPrivateNetworkRefusal, validateCalDAV, type CalDAVFormErrors, type CalDAVFormState } from './form'
import { presetById, urlAfterPreset, type PresetId } from './presets'
import { PresetPicker } from './PresetPicker'
import { PrivateNetworkHint } from './PrivateNetworkHint'

const FORM_ID = 'add-caldav-form'

/**
 * AddCalDAVSheet: "Add CalDAV account" in two steps. First the server, user
 * name and app password (write-only: held in this component's state until the
 * request is sent, never stored or echoed); on success the account exists and
 * the sheet asks which calendar to use by default.
 */
export function AddCalDAVSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      {/* The body is remounted per opening, so a closed sheet keeps nothing typed. */}
      {open && <SheetBody onClose={onClose} />}
    </Sheet>
  )
}

function SheetBody({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient()
  const [form, setForm] = React.useState<CalDAVFormState>(() => emptyCalDAVForm())
  const [errors, setErrors] = React.useState<CalDAVFormErrors>({})
  const [formError, setFormError] = React.useState<string>()
  const [busy, setBusy] = React.useState(false)
  const [created, setCreated] = React.useState<Account>()
  const [calendarId, setCalendarId] = React.useState('')

  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: calendarAccountsKey }), qc.invalidateQueries({ queryKey: notifyKeys.integrations })])

  if (created) {
    const cals = created.calendars
    const chosen = calendarId || created.default_calendar_id
    const finish = async () => {
      setBusy(true)
      try {
        if (chosen && chosen !== created.default_calendar_id) await updateAccount(created, { default_calendar_id: chosen })
        announce(`${created.display_name} connected`, 'success')
        void refresh()
        onClose()
      } catch (e) {
        announce(errorMessage(e), 'error')
        setBusy(false)
      }
    }
    return (
      <SheetContent
        title="Choose a calendar"
        description={`Connected to ${created.display_name}. Items you add to your calendar go to the default calendar unless you pick another.`}
        leading={<CalendarDays className="size-4 text-location-fg" strokeWidth={1.75} aria-hidden="true" />}
        width={480}
        bodyClassName="pt-1"
        footer={
          <Button variant="primary" size="lg" onClick={() => void finish()} disabled={busy || !chosen} className="w-full sm:w-auto">
            <Check aria-hidden="true" strokeWidth={1.75} /> {busy ? 'Saving…' : 'Done'}
          </Button>
        }
        onInteractOutside={(e) => e.preventDefault()}
      >
        <Field label="Default calendar" hint={cals.length === 1 ? 'This is the only calendar Orbit can write events to.' : `Orbit found ${cals.length} calendars you can write events to.`}>
          {(p) => (
            <NativeSelect {...p} value={chosen} onChange={(e) => setCalendarId(e.target.value)} disabled={busy} className="text-primary">
              {cals.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
      </SheetContent>
    )
  }

  const preset = presetById(form.preset)
  const set = (patch: Partial<CalDAVFormState>) => {
    setForm((f) => ({ ...f, ...patch }))
    setErrors((e) => {
      const next = { ...e }
      for (const k of Object.keys(patch)) {
        if (k === 'serverUrl') delete next.server_url
        if (k === 'username') delete next.username
        if (k === 'password') delete next.password
      }
      return next
    })
    setFormError(undefined)
  }

  const submit = async () => {
    const local = validateCalDAV(form)
    setErrors(local)
    if (Object.keys(local).length > 0) {
      setFormError(undefined)
      return
    }
    setBusy(true)
    setFormError(undefined)
    try {
      const account = await createAccount(createPayload(form))
      // The password has done its job: drop it from state before moving on.
      setForm((f) => ({ ...f, password: '' }))
      setCalendarId(account.default_calendar_id)
      setCreated(account)
      void refresh()
    } catch (e) {
      if (e instanceof ApiError && e.status === 422) {
        const fe = e.fieldErrors()
        const mapped: CalDAVFormErrors = { server_url: fe.server_url, username: fe.username, password: fe.password, display_name: fe.display_name }
        setErrors(mapped)
        if (!mapped.server_url && !mapped.username && !mapped.password && !mapped.display_name) setFormError(e.message)
      } else {
        setFormError(errorMessage(e))
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <SheetContent
      title="Add CalDAV account"
      description="iCloud, Fastmail, Nextcloud, Radicale and other CalDAV servers. Orbit finds your calendars on its own."
      leading={<CalendarDays className="size-4 text-mcp-fg" strokeWidth={1.75} aria-hidden="true" />}
      width={480}
      bodyClassName="pt-1"
      footer={
        <>
          <Button size="lg" onClick={onClose} disabled={busy} className="w-full sm:w-auto">
            Cancel
          </Button>
          <Button type="submit" form={FORM_ID} variant="primary" size="lg" disabled={busy} className="w-full sm:w-auto">
            {busy ? 'Connecting…' : 'Connect account'}
          </Button>
        </>
      }
    >
      <form
        id={FORM_ID}
        noValidate
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
        className="flex flex-col gap-5"
      >
        <div className="flex flex-col gap-1.5">
          <span className="text-meta text-secondary" id="preset-label">
            Provider
          </span>
          <PresetPicker
            value={form.preset}
            onChange={(id: PresetId) => {
              set({ preset: id, serverUrl: urlAfterPreset(form.serverUrl, id) })
            }}
          />
        </div>
        {formError && (
          <p role="alert" className="rounded-md border border-urgent/25 bg-urgent-soft px-3 py-2.5 text-[13px] leading-5 text-urgent-fg">
            {formError}
          </p>
        )}
        <Field label="Server address" required error={errors.server_url} hint={preset.urlHint}>
          {(p) => (
            <Input
              {...p}
              type="url"
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder={preset.urlPlaceholder}
              value={form.serverUrl}
              onChange={(e) => set({ serverUrl: e.target.value })}
              inputSize="lg"
             
            />
          )}
        </Field>
        {isPrivateNetworkRefusal(errors.server_url) && <PrivateNetworkHint />}
        <Field label={preset.usernameLabel} required error={errors.username}>
          {(p) => (
            <Input
              {...p}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              value={form.username}
              onChange={(e) => set({ username: e.target.value })}
              inputSize="lg"
             
            />
          )}
        </Field>
        <Field label="App password" required error={errors.password} hint={preset.passwordHint}>
          {(p) => (
            <Input
              {...p}
              type="password"
              autoComplete="new-password"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              value={form.password}
              onChange={(e) => set({ password: e.target.value })}
              inputSize="lg"
             
            />
          )}
        </Field>
        <Field label="Name (optional)" error={errors.display_name} hint="Shown in Orbit. Defaults to the server’s host name.">
          {(p) => <Input {...p} value={form.displayName} onChange={(e) => set({ displayName: e.target.value })} inputSize="lg" maxLength={100} />}
        </Field>
        <p className="text-meta leading-4 font-normal text-muted">Orbit stores the password encrypted and never shows it again. Use an app password, not your main one.</p>
      </form>
    </SheetContent>
  )
}
