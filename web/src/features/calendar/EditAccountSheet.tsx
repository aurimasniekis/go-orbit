import { useQueryClient } from '@tanstack/react-query'
import { KeyRound } from 'lucide-react'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/field'
import { Input, NativeSelect } from '@/components/ui/input'
import { Sheet, SheetContent } from '@/components/ui/sheet'
import { announce } from '@/lib/announce'
import { ApiError, errorMessage } from '@/lib/api/client'
import { notifyKeys } from '@/features/notifications/api'
import { calendarAccountsKey, updateAccount, type Account } from './api'
import { hasChanges, initialEdit, isPrivateNetworkRefusal, patchPayload, type EditState } from './form'
import { presetForUrl } from './presets'
import { PrivateNetworkHint } from './PrivateNetworkHint'
import { accountStatus } from './status'

const FORM_ID = 'edit-calendar-account'

/**
 * EditAccountSheet: rename, default calendar and (CalDAV) server, user name
 * and a new app password. Only changed fields are sent; the password only
 * when one was typed. `reconnect` opens it for a needs_reauth account.
 */
export function EditAccountSheet({ account, onClose }: { account: Account | null; onClose: () => void }) {
  return (
    <Sheet open={account !== null} onOpenChange={(o) => !o && onClose()}>
      {account && <Body key={account.id} account={account} onClose={onClose} />}
    </Sheet>
  )
}

function Body({ account, onClose }: { account: Account; onClose: () => void }) {
  const qc = useQueryClient()
  const caldav = account.provider === 'caldav'
  const reauth = accountStatus(account).needsReauth
  const [edit, setEdit] = React.useState<EditState>(() => initialEdit(account))
  const [errors, setErrors] = React.useState<Record<string, string>>({})
  const [formError, setFormError] = React.useState<string>()
  const [busy, setBusy] = React.useState(false)
  const set = (patch: Partial<EditState>) => {
    setEdit((e) => ({ ...e, ...patch }))
    setErrors({})
    setFormError(undefined)
  }
  const hint = presetForUrl(edit.serverUrl)?.passwordHint

  const save = async () => {
    const patch = patchPayload(account, edit)
    if (!hasChanges(patch)) return onClose()
    setBusy(true)
    try {
      const next = await updateAccount(account, patch)
      announce(reauth && next.status === 'active' ? `${next.display_name} reconnected` : 'Account updated', 'success')
      await Promise.all([qc.invalidateQueries({ queryKey: calendarAccountsKey }), qc.invalidateQueries({ queryKey: notifyKeys.integrations })])
      onClose()
    } catch (e) {
      if (e instanceof ApiError && e.status === 422) {
        const fe = e.fieldErrors()
        setErrors(fe)
        if (Object.keys(fe).length === 0) setFormError(e.message)
      } else {
        setFormError(errorMessage(e))
      }
      setBusy(false)
    }
  }

  return (
    <SheetContent
      title={reauth && caldav ? 'Update password' : 'Edit account'}
      description={account.display_name}
      leading={<KeyRound className="size-4 text-muted" strokeWidth={1.75} aria-hidden="true" />}
      width={480}
      bodyClassName="pt-1"
      footer={
        <>
          <Button size="lg" onClick={onClose} disabled={busy} className="w-full sm:w-auto">
            Cancel
          </Button>
          <Button type="submit" form={FORM_ID} variant="primary" size="lg" disabled={busy} className="w-full sm:w-auto">
            {busy ? 'Saving…' : reauth && caldav ? 'Update password' : 'Save'}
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
          void save()
        }}
        className="flex flex-col gap-5"
      >
        {reauth && caldav && <p className="rounded-md border border-time/25 bg-time-soft px-3 py-2.5 text-[13px] leading-5 text-time-fg">The server refused the saved password. Enter a new app password to reconnect. Changes made meanwhile are waiting and are sent straight after.</p>}
        {formError && (
          <p role="alert" className="rounded-md border border-urgent/25 bg-urgent-soft px-3 py-2.5 text-[13px] leading-5 text-urgent-fg">
            {formError}
          </p>
        )}
        <Field label="Name" error={errors.display_name}>
          {(p) => <Input {...p} value={edit.displayName} onChange={(e) => set({ displayName: e.target.value })} inputSize="lg" maxLength={100} />}
        </Field>
        <Field label="Default calendar" error={errors.default_calendar_id} hint="Used when you add an item to your calendar without picking one.">
          {(p) => (
            <NativeSelect {...p} value={edit.defaultCalendarId} onChange={(e) => set({ defaultCalendarId: e.target.value })} className="text-primary">
              {account.calendars.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
        {caldav ? (
          <>
            <Field label="Server address" error={errors.server_url} hint="Changing it, the user name or the password checks the login again.">
              {(p) => <Input {...p} type="url" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={edit.serverUrl} onChange={(e) => set({ serverUrl: e.target.value })} inputSize="lg" />}
            </Field>
            {isPrivateNetworkRefusal(errors.server_url) && <PrivateNetworkHint />}
            <Field label="User name" error={errors.username}>
              {(p) => <Input {...p} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={edit.username} onChange={(e) => set({ username: e.target.value })} inputSize="lg" />}
            </Field>
            <Field label="New app password" error={errors.password} hint={hint ?? 'Leave blank to keep the saved password.'}>
              {(p) => <Input {...p} type="password" autoComplete="new-password" autoCapitalize="off" autoCorrect="off" spellCheck={false} autoFocus={reauth} value={edit.password} onChange={(e) => set({ password: e.target.value })} inputSize="lg" />}
            </Field>
          </>
        ) : (
          <p className="text-[13px] leading-5 text-muted">
            Signed in to Google as <span className="text-secondary">{account.username}</span>. To use another Google account, disconnect this one and connect again.
          </p>
        )}
      </form>
    </SheetContent>
  )
}
