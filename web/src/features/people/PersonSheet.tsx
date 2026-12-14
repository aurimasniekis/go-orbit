import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Lock, Trash2 } from 'lucide-react'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Sheet, SheetContent } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/feedback'
import { announce } from '@/lib/announce'
import { ApiError, errorMessage } from '@/lib/api/client'
import { formatDateTime } from '@/lib/format'
import { compactIconStyle, iconStyleKey, type IconStyle } from '@/lib/icon-style'
import { can, useSession } from '@/lib/session'
import { deliveryKeys } from '@/features/webhooks/api'
import { AvatarPicker } from './AvatarPicker'
import { BotActions } from './BotActions'
import { BotForm, type BotFormErrors } from './BotForm'
import { useFilterCheck, type FilterCheckState } from './FilterField'
import { PersonAvatar } from './PersonAvatar'
import { RecentDeliveries } from './RecentDeliveries'
import { SecretPanel } from './SecretPanel'
import { createPerson, deletePerson, hostOf, peopleKeys, peopleQuery, rotateSecret, updateMyPerson, updatePerson, type Person } from './api'
import { createInput, initialForm, patchFor, urlProblem, type BotFormState } from './form'
import { validateHandle } from './handle'
import { headerErrors } from './headers'

export type SheetTarget = { kind: 'new' } | { kind: 'person'; id: string }

interface Secret {
  personId: string
  value: string
  rotated: boolean
}

/**
 * PersonSheet is the right-side sheet (bottom sheet on phones) for "New bot"
 * and for one person. The signing secret is held in this component's state
 * only: it is shown until the sheet closes and is never written anywhere.
 */
export function PersonSheet({ target, onClose, onOpenPerson }: { target: SheetTarget | null; onClose: () => void; onOpenPerson: (id: string) => void }) {
  const open = target !== null
  const [secret, setSecret] = React.useState<Secret>()
  React.useEffect(() => {
    if (!open) setSecret(undefined)
  }, [open])
  const people = useQuery({ ...peopleQuery, enabled: open })
  const person = target?.kind === 'person' ? people.data?.find((p) => p.id === target.id) : undefined
  const key = target?.kind === 'person' ? target.id : 'new'
  const title = target?.kind === 'new' ? 'New bot' : person ? `@${person.handle}` : 'Person'

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        title={title}
        description={target?.kind === 'new' ? 'A webhook persona: mention it in an item and Orbit sends the item to its URL.' : person ? person.display_name : undefined}
        leading={person ? <PersonAvatar name={person.display_name} color={person.color} icon={person.icon} iconStyle={person.icon_style} /> : undefined}
        width={480}
        bodyClassName="pt-1"
      >
        {target && (
          <SheetBody
            key={key}
            target={target}
            person={person}
            loading={people.isPending}
            others={(people.data ?? []).filter((p) => p.id !== person?.id).map((p) => p.handle)}
            secret={secret && secret.personId === (person?.id ?? '') ? secret : undefined}
            setSecret={setSecret}
            onClose={onClose}
            onOpenPerson={onOpenPerson}
          />
        )}
      </SheetContent>
    </Sheet>
  )
}

function SheetBody({
  target,
  person,
  loading,
  others,
  secret,
  setSecret,
  onClose,
  onOpenPerson,
}: {
  target: SheetTarget
  person: Person | undefined
  loading: boolean
  others: string[]
  secret: Secret | undefined
  setSecret: (s: Secret | undefined) => void
  onClose: () => void
  onOpenPerson: (id: string) => void
}) {
  const { data: s } = useSession()
  const canManage = can(s, 'automations.manage')
  if (target.kind === 'new') {
    return canManage ? <BotEditor key="new" person={undefined} others={others} secret={undefined} setSecret={setSecret} onClose={onClose} onOpenPerson={onOpenPerson} /> : <ReadOnlyNote />
  }
  if (!person) {
    return loading ? (
      <div className="flex flex-col gap-3" aria-busy="true">
        <Skeleton className="h-16 rounded-md" />
        <Skeleton className="h-40 rounded-md" />
      </div>
    ) : (
      <p className="py-6 text-[13px] text-muted">This person no longer exists. They may have been deleted.</p>
    )
  }
  if (person.kind === 'human') {
    return person.user_id && person.user_id === s?.user?.id && can(s, 'items.write') ? <OwnPersonEditor person={person} onClose={onClose} /> : <Summary person={person} />
  }
  return canManage ? <BotEditor key={person.id} person={person} others={others} secret={secret} setSecret={setSecret} onClose={onClose} onOpenPerson={onOpenPerson} /> : <Summary person={person} />
}

function ReadOnlyNote() {
  return (
    <p className="flex items-start gap-2 py-4 text-[13px] leading-5 text-muted">
      <Lock className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
      Creating bots needs the automations.manage permission.
    </p>
  )
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:gap-4">
      <dt className="w-32 shrink-0 text-meta text-muted">{label}</dt>
      <dd className="min-w-0 text-[13px] leading-5 break-words text-primary">{children}</dd>
    </div>
  )
}

/** Summary is the read-only view: other humans, and bots for people without automations.manage (host only, no secret actions). */
function Summary({ person }: { person: Person }) {
  const w = person.webhook
  return (
    <div className="flex flex-col gap-4">
      <dl className="divide-y divide-subtle">
        <Fact label="Handle">
          <code className="font-mono">@{person.handle}</code>
        </Fact>
        <Fact label="Display name">{person.display_name}</Fact>
        <Fact label="Kind">{person.kind === 'human' ? 'Human' : 'Webhook bot'}</Fact>
        {w && (
          <>
            <Fact label="Endpoint">
              <code className="font-mono">{hostOf(w.url)}</code>
              {w.url_redacted && <span className="text-muted"> · the full address needs automations.manage</span>}
            </Fact>
            <Fact label="Status">{w.enabled ? 'Enabled' : 'Disabled'}</Fact>
            {w.when && (
              <Fact label="Only when">
                <code className="font-mono text-[12px]">{w.when}</code>
              </Fact>
            )}
          </>
        )}
      </dl>
      <p className="flex items-start gap-2 text-[13px] leading-5 text-muted">
        <Lock className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        {w ? 'Changing bots, their secrets and deliveries needs the automations.manage permission.' : 'People edit their own profile. Ask them to change their name or avatar.'}
      </p>
    </div>
  )
}

/** OwnPersonEditor edits the signed-in user's own person (display name, avatar) through the own-person operation. */
function OwnPersonEditor({ person, onClose }: { person: Person; onClose: () => void }) {
  const qc = useQueryClient()
  const [name, setName] = React.useState(person.display_name)
  const [color, setColor] = React.useState(person.color)
  const [icon, setIcon] = React.useState(person.icon)
  const [iconStyle, setIconStyle] = React.useState<IconStyle>(person.icon_style ?? {})
  const [err, setErr] = React.useState<string>()
  const [busy, setBusy] = React.useState(false)
  const dirty = name.trim() !== person.display_name || color !== person.color || icon !== person.icon || iconStyleKey(iconStyle) !== iconStyleKey(person.icon_style)
  const save = async () => {
    if (!name.trim()) return setErr('Enter a name')
    setBusy(true)
    setErr(undefined)
    try {
      await updateMyPerson(person, { display_name: name.trim(), color, icon, icon_style: compactIconStyle(iconStyle) })
      await qc.invalidateQueries({ queryKey: peopleKeys.all })
      announce('Profile saved.', 'success')
      onClose()
    } catch (e) {
      setErr(e instanceof ApiError ? (e.fieldErrors().display_name ?? e.message) : errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      className="flex flex-col gap-5"
    >
      <Field label="Handle" hint="Follows your username.">
        {(p) => <Input {...p} readOnly value={`@${person.handle}`} className="font-mono" inputSize="lg" />}
      </Field>
      <Field label="Display name" required error={err}>
        {(p) => <Input {...p} value={name} onChange={(e) => setName(e.target.value)} inputSize="lg" />}
      </Field>
      <div className="flex flex-col gap-1.5">
        <Label>Avatar</Label>
        <AvatarPicker name={name} color={color} icon={icon} iconStyle={iconStyle} onColor={setColor} onIcon={setIcon} onIconStyle={setIconStyle} />
      </div>
      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <Button size="lg" onClick={onClose}>
          Cancel
        </Button>
        <Button size="lg" type="submit" variant="primary" disabled={!dirty || busy}>
          {busy ? 'Saving…' : 'Save changes'}
        </Button>
      </div>
    </form>
  )
}

/** BotEditor creates a bot or edits one; after create it shows the secret once. */
function BotEditor({
  person,
  others,
  secret,
  setSecret,
  onClose,
  onOpenPerson,
}: {
  person: Person | undefined
  others: string[]
  secret: Secret | undefined
  setSecret: (s: Secret | undefined) => void
  onClose: () => void
  onOpenPerson: (id: string) => void
}) {
  const qc = useQueryClient()
  const [form, setForm] = React.useState<BotFormState>(() => initialForm(person))
  const set = (patch: Partial<BotFormState>) => {
    setForm((f) => ({ ...f, ...patch }))
    if ('when' in patch) setServerFilter(undefined)
  }
  const [submitted, setSubmitted] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [formError, setFormError] = React.useState<string>()
  const [serverErrors, setServerErrors] = React.useState<BotFormErrors>({})
  const [serverFilter, setServerFilter] = React.useState<FilterCheckState>()
  const [deleting, setDeleting] = React.useState(false)
  const [rotating, setRotating] = React.useState(false)
  const liveCheck = useFilterCheck(form.when)
  const check = serverFilter ?? liveCheck

  const handleProblem = form.handle || submitted ? validateHandle(form.handle, others) : undefined
  const errors: BotFormErrors = { handle: handleProblem ?? serverErrors.handle, url: (submitted ? urlProblem(form.url) : undefined) ?? serverErrors.url, display_name: serverErrors.display_name }
  const patch = person ? patchFor(person, form) : undefined
  const dirty = !person || Object.keys(patch ?? {}).length > 0

  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: peopleKeys.all }), qc.invalidateQueries({ queryKey: deliveryKeys.all })])

  const submit = async () => {
    setSubmitted(true)
    setFormError(undefined)
    setServerErrors({})
    const bad = validateHandle(form.handle, others) || urlProblem(form.url) || Object.keys(headerErrors(form.headerRows)).length > 0 || check.state === 'error'
    if (bad) return
    setBusy(true)
    try {
      if (!person) {
        const { secret: value, ...created } = await createPerson(createInput(form))
        qc.setQueryData<Person[]>(peopleKeys.list, (old) => [...(old ?? []), created])
        await refresh()
        setSecret({ personId: created.id, value, rotated: false })
        onOpenPerson(created.id)
        announce(`Bot @${created.handle} created.`, 'success')
      } else {
        await updatePerson(person, patch!)
        await refresh()
        announce('Bot saved.', 'success')
        setForm((f) => ({ ...f, headersMode: 'keep', headerRows: [] }))
      }
    } catch (e) {
      if (e instanceof ApiError) {
        const f = e.fieldErrors()
        setServerErrors({ handle: f.handle, url: f.url, display_name: f.display_name })
        if (e.code === 'invalid_filter') setServerFilter({ state: 'error', message: e.message, position: (e.details as { position?: number } | undefined)?.position })
        else if (!f.handle && !f.url && !f.display_name) setFormError(errorMessage(e))
      } else setFormError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const rotate = async () => {
    if (!person) return
    try {
      const r = await rotateSecret(person)
      setSecret({ personId: person.id, value: r.secret, rotated: true })
      await qc.invalidateQueries({ queryKey: peopleKeys.all })
    } catch (e) {
      announce(errorMessage(e), 'error')
      throw e
    }
  }
  const remove = async () => {
    if (!person) return
    try {
      await deletePerson(person)
    } catch (e) {
      announce(errorMessage(e), 'error')
      throw e
    }
    await refresh()
    announce(`Bot @${person.handle} deleted.`, 'success')
    onClose()
  }

  const w = person?.webhook
  return (
    <div className="flex flex-col gap-6">
      {person && secret && <SecretPanel handle={person.handle} secret={secret.value} rotated={secret.rotated} />}
      {w && !w.enabled && w.disabled_reason && (
        <p role="status" className="rounded-md border border-time/30 bg-time-soft px-3 py-2 text-[13px] leading-5 text-time-fg">
          Disabled: {w.disabled_reason}. Turn Enabled on and save to resume deliveries.
        </p>
      )}
      {w?.previous_secret_expires_at && !secret && (
        <p className="text-meta font-normal text-muted">
          After a rotation the previous secret also signs until <span className="font-mono">{formatDateTime(w.previous_secret_expires_at)}</span>.
        </p>
      )}
      <BotForm
        id="bot-form"
        form={form}
        set={set}
        errors={errors}
        storedHeaderNames={w?.header_names ?? []}
        check={check}
        showHeaderErrors={submitted}
        onSubmit={() => void submit()}
      />
      {formError && (
        <p role="alert" className="text-[13px] text-urgent-fg">
          {formError}
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button size="lg" onClick={onClose}>
          {person ? 'Close' : 'Cancel'}
        </Button>
        <Button size="lg" type="submit" form="bot-form" variant="primary" disabled={busy || !dirty}>
          {busy ? 'Saving…' : person ? 'Save changes' : 'Create bot'}
        </Button>
      </div>

      {person && (
        <>
          <hr className="border-subtle" />
          <BotActions person={person} onRotate={() => setRotating(true)} />
          <RecentDeliveries person={person} />
          <hr className="border-subtle" />
          <section aria-labelledby="bot-danger" className="flex flex-col gap-2">
            <h3 id="bot-danger" className="text-section text-primary">
              Delete
            </h3>
            <p className="text-[13px] leading-5 text-muted">Deleting @{person.handle} also deletes its delivery history. Items that mention it keep the text.</p>
            <Button variant="danger" size="md" className="self-start pointer-coarse:h-11" onClick={() => setDeleting(true)}>
              <Trash2 aria-hidden="true" /> Delete bot
            </Button>
          </section>
          <ConfirmDialog
            open={rotating}
            onOpenChange={setRotating}
            title={`Rotate the secret for @${person.handle}?`}
            description="Orbit starts signing with a new secret, which is shown once. The old secret keeps working for 24 hours, so update your receiver within that time."
            confirmLabel="Rotate secret"
            onConfirm={rotate}
          />
          <ConfirmDialog
            open={deleting}
            onOpenChange={setDeleting}
            title={`Delete @${person.handle}?`}
            description="The bot and its delivery history are removed. This cannot be undone."
            confirmLabel="Delete bot"
            tone="danger"
            onConfirm={remove}
          />
        </>
      )}
      {!person && (
        <p className="text-meta font-normal text-muted">
          After you create the bot, Orbit shows its signing secret once, with receiver code to verify requests.
        </p>
      )}
    </div>
  )
}
