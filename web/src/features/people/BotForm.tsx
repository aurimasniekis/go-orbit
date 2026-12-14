import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { AvatarPicker } from './AvatarPicker'
import { FilterField, type FilterCheckState } from './FilterField'
import { HeadersEditor } from './HeadersEditor'
import type { BotFormState } from './form'
import { normalizeHandle } from './handle'

export interface BotFormErrors {
  handle?: string
  display_name?: string
  url?: string
}

/** BotForm holds the fields shared by "New bot" and bot detail. It is controlled; PersonSheet owns validation and saving. */
export function BotForm({
  id,
  form,
  set,
  errors,
  storedHeaderNames,
  check,
  showHeaderErrors,
  onSubmit,
}: {
  id: string
  form: BotFormState
  set: (patch: Partial<BotFormState>) => void
  errors: BotFormErrors
  storedHeaderNames: string[]
  check: FilterCheckState
  showHeaderErrors: boolean
  onSubmit: () => void
}) {
  const shownName = form.displayName.trim() || normalizeHandle(form.handle) || 'Bot'
  return (
    <form
      id={id}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit()
      }}
      className="flex flex-col gap-5"
    >
      <Field label="Handle" required error={errors.handle} hint="What you type after @ to mention it. Lower-case letters, digits, _ . -">
        {(p) => (
          <div className="relative">
            <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 font-mono text-[14px] text-muted">
              @
            </span>
            <Input
              {...p}
              autoFocus={!form.handle}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder="home-bot"
              value={form.handle}
              onChange={(e) => set({ handle: e.target.value })}
              className="pl-7 font-mono"
              inputSize="lg"
            />
          </div>
        )}
      </Field>
      <Field label="Display name" error={errors.display_name} hint="Shown in lists. Defaults to the handle.">
        {(p) => <Input {...p} placeholder="Home bot" value={form.displayName} onChange={(e) => set({ displayName: e.target.value })} inputSize="lg" />}
      </Field>
      <Field label="Webhook URL" required error={errors.url} hint="Orbit POSTs the mentioned item here, signed. Public http(s) addresses only.">
        {(p) => (
          <Input
            {...p}
            type="url"
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="https://hooks.example.com/orbit"
            value={form.url}
            onChange={(e) => set({ url: e.target.value })}
            className="font-mono text-[13px]"
            inputSize="lg"
          />
        )}
      </Field>
      <div className="flex flex-col gap-1.5">
        <Label>Static headers (optional)</Label>
        <HeadersEditor storedNames={storedHeaderNames} mode={form.headersMode} rows={form.headerRows} showErrors={showHeaderErrors} onChange={(m, r) => set({ headersMode: m, headerRows: r })} />
      </div>
      <FilterField value={form.when} onChange={(when) => set({ when })} check={check} />
      <div className="flex flex-col gap-1.5">
        <Label>Avatar</Label>
        <AvatarPicker name={shownName} color={form.color} icon={form.icon} iconStyle={form.iconStyle} onColor={(color) => set({ color })} onIcon={(icon) => set({ icon })} onIconStyle={(iconStyle) => set({ iconStyle })} />
      </div>
      <div className="flex min-h-11 items-center justify-between gap-3 rounded-md border border-subtle bg-canvas px-3 py-2">
        <div className="min-w-0">
          <Label htmlFor={`${id}-enabled`} className="text-[13px] text-primary">
            Enabled
          </Label>
          <p className="text-meta font-normal text-muted">Disabled bots receive nothing.</p>
        </div>
        <Switch id={`${id}-enabled`} checked={form.enabled} onCheckedChange={(enabled) => set({ enabled })} />
      </div>
    </form>
  )
}
