import { CircleCheck } from 'lucide-react'
import * as React from 'react'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Segmented } from '@/components/ui/segmented'
import { Switch } from '@/components/ui/switch'
import { Combobox } from '@/features/items/components/Combobox'
import { useLabelKeys } from '@/features/items/queries'
import { cn } from '@/lib/utils'
import type { RuleAction, TargetBy } from './api'
import { setAction, type DraftErrors, type RuleDraft } from './draft'
import { ExprField } from './editor/ExprField'
import type { ExprCompletionDeps } from './editor/expr-lang'
import { FieldsEditor } from './FieldsEditor'

interface RuleFormProps {
  draft: RuleDraft
  set: (fn: (d: RuleDraft) => RuleDraft) => void
  errors: DraftErrors
  completions: ExprCompletionDeps
  durableName?: string
  checking: boolean
  onSubmit: () => void
}

const TARGETS: { value: TargetBy; label: string; hint: string; placeholder: string }[] = [
  { value: 'label', label: 'Label', hint: 'The item whose label holds this value (a correlation key, e.g. a tracking number).', placeholder: 'payload.tracking' },
  { value: 'item_id', label: 'Item id', hint: 'The expression yields an item id (itm_…).', placeholder: 'payload.orbit_item_id' },
  { value: 'source_event_id', label: 'Source event', hint: 'The item a Pulse event created: the expression yields that event’s id.', placeholder: 'payload.parent_event_id' },
]

function Section({ n, title, hint, children }: { n: number; title: string; hint?: React.ReactNode; children: React.ReactNode }) {
  const id = React.useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div>
        <h3 id={id} className="flex items-baseline gap-2 text-section text-primary">
          <span className="font-mono text-micro text-muted" aria-hidden="true">
            {n}
          </span>
          {title}
        </h3>
        {hint && <p className="mt-0.5 pl-[18px] text-meta font-normal text-muted">{hint}</p>}
      </div>
      {children}
    </section>
  )
}

/** RuleForm edits a draft: name, subject, when, action (with the update target) and the item fields. */
export function RuleForm({ draft, set, errors, completions, durableName, checking, onSubmit }: RuleFormProps) {
  const { list: keys } = useLabelKeys()
  const target = TARGETS.find((t) => t.value === draft.targetBy) ?? TARGETS[0]!
  return (
    <form
      id="pulse-rule-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit()
      }}
      className="flex flex-col gap-7"
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-end gap-4">
          <Field label="Name" required error={errors.name} className="min-w-0 flex-1">
            {(p) => <Input {...p} value={draft.name} onChange={(e) => set((d) => ({ ...d, name: e.target.value }))} inputSize="lg" placeholder="Review requests" maxLength={100} className="pointer-coarse:text-[16px]" />}
          </Field>
          <span className="flex h-10 shrink-0 items-center gap-2 pointer-coarse:h-11">
            <Switch id="pulse-rule-enabled" checked={draft.enabled} onCheckedChange={(on) => set((d) => ({ ...d, enabled: on }))} />
            <label htmlFor="pulse-rule-enabled" className="text-[13px] text-secondary">
              Enabled
            </label>
          </span>
        </div>
        <Field label="Description" hint="Optional. What this rule is for.">
          {(p) => <Input {...p} value={draft.description} onChange={(e) => set((d) => ({ ...d, description: e.target.value }))} maxLength={1000} className="pointer-coarse:text-[16px]" />}
        </Field>
      </div>

      <Section n={1} title="Subject" hint="The Pulse subject filter this rule listens to.">
        <Field
          label="Subject filter"
          required
          error={errors.subject}
          hint={
            <>
              <code className="font-mono">*</code> matches one token, a final <code className="font-mono">&gt;</code> the rest. Orbit’s own <code className="font-mono">evt.orbit.&gt;</code> events are never consumed.
            </>
          }
        >
          {(p) => (
            <Input
              {...p}
              value={draft.subject}
              onChange={(e) => set((d) => ({ ...d, subject: e.target.value }))}
              inputSize="lg"
              placeholder="evt.github.pr.>"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              className="font-mono text-[13px] pointer-coarse:text-[16px]"
            />
          )}
        </Field>
        {durableName && (
          <p className="text-meta font-normal text-muted">
            Durable consumer <code className="font-mono text-secondary select-all">{durableName}</code>: grant it on this subject in pulsed.
          </p>
        )}
      </Section>

      <Section n={2} title="When" hint="Optional. The rule acts only when this is true; empty means every event.">
        <ExprField
          label="Condition"
          value={draft.when}
          onChange={(v) => set((d) => ({ ...d, when: v }))}
          multiline
          placeholder={'type == "github.pr.review_requested.v1" && payload.requested_reviewer == "me"'}
          error={errors.when}
          completions={completions}
          hint={
            <>
              Event: <code className="font-mono">subject tokens type source id time payload</code>. Helpers: <code className="font-mono">default json parseTime formatTime unix truncate slug</code>. Ctrl+Space suggests.
            </>
          }
          aside={
            checking ? (
              <span className="text-micro text-muted">Checking…</span>
            ) : (
              !errors.when &&
              draft.when.trim() && (
                <span className="inline-flex items-center gap-1 text-micro text-location-fg">
                  <CircleCheck className="size-3" strokeWidth={1.75} aria-hidden="true" /> Compiles
                </span>
              )
            )
          }
        />
      </Section>

      <Section n={3} title="Action" hint="What happens for each matching event.">
        <Segmented<RuleAction>
          label="Action"
          value={draft.action}
          onValueChange={(a) => set((d) => setAction(d, a))}
          options={[
            { value: 'create_item', label: 'Create item' },
            { value: 'update_item', label: 'Update item' },
          ]}
          className="self-start [&>button]:pointer-coarse:h-10"
        />
        {draft.action === 'create_item' ? (
          <p className="text-meta font-normal text-muted">A new item for you, with source Pulse, in the Inbox unless Triaged is set.</p>
        ) : (
          <div className="flex flex-col gap-3 rounded-md border border-subtle bg-surface p-3">
            <div className="flex flex-col gap-1.5">
              <span className="text-meta text-secondary" id="pulse-target-by">
                Find the item by
              </span>
              <Segmented<TargetBy> label="Find the item by" value={draft.targetBy} onValueChange={(b) => set((d) => ({ ...d, targetBy: b }))} options={TARGETS.map((t) => ({ value: t.value, label: t.label }))} className="self-start [&>button]:pointer-coarse:h-10" />
              <p className="text-micro text-muted">{target.hint} The newest match wins.</p>
            </div>
            <div className={cn('grid gap-3', draft.targetBy === 'label' && 'sm:grid-cols-[10rem_minmax(0,1fr)]')}>
              {draft.targetBy === 'label' && (
                <div className="flex flex-col gap-1.5">
                  <span className="text-meta text-secondary">Label key</span>
                  <Combobox
                    label="Target label key"
                    value={draft.targetLabelKey}
                    onValueChange={(v) => set((d) => ({ ...d, targetLabelKey: v }))}
                    onPick={(v) => set((d) => ({ ...d, targetLabelKey: v }))}
                    options={keys.filter((k) => k.key.startsWith(draft.targetLabelKey.trim()) && k.key !== draft.targetLabelKey.trim()).map((k) => ({ value: k.key, hint: k.name }))}
                    openOnFocus
                    placeholder="tracking"
                    aria-invalid={errors.targetLabelKey ? true : undefined}
                    inputClassName="font-mono text-[13px] pointer-coarse:text-[16px]"
                  />
                  {errors.targetLabelKey && <p className="text-meta font-normal text-urgent-fg">{errors.targetLabelKey}</p>}
                </div>
              )}
              <ExprField label="Value" value={draft.targetExpr} onChange={(v) => set((d) => ({ ...d, targetExpr: v }))} placeholder={target.placeholder} error={errors.targetExpr} completions={completions} />
            </div>
            <div className="flex min-h-11 items-start gap-3 text-[13px] leading-5">
              <Switch id="pulse-rule-fallback" checked={draft.fallbackCreate} onCheckedChange={(on) => set((d) => setAction({ ...d, fallbackCreate: on }, d.action))} aria-describedby="pulse-rule-fallback-h" className="mt-0.5" />
              <span>
                <label htmlFor="pulse-rule-fallback" className="text-primary">
                  Create the item when none is found
                </label>
                <span id="pulse-rule-fallback-h" className="block text-meta font-normal text-muted">
                  Otherwise the event is skipped. Needs a Title field.
                </span>
              </span>
            </div>
          </div>
        )}
      </Section>

      <Section n={4} title="Fields" hint="Each field is an expression over the event. A field that yields nil is left unset.">
        <FieldsEditor draft={draft} set={(fn) => set((d) => ensureTitle(fn(d)))} errors={errors} completions={completions} />
      </Section>

      {errors.form.length > 0 && (
        <ul role="alert" className="flex flex-col gap-1 rounded-md border border-urgent/30 bg-urgent-soft px-3 py-2 text-[13px] text-urgent-fg">
          {errors.form.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
      )}
    </form>
  )
}

/** A rule that needs a title keeps its title row. */
function ensureTitle(d: RuleDraft): RuleDraft {
  return (d.action === 'create_item' || d.fallbackCreate) && d.fields.title === undefined ? { ...d, fields: { title: '', ...d.fields } } : d
}
