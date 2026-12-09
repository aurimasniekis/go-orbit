import { ArrowRight, Braces, List, Plus, X } from 'lucide-react'
import * as React from 'react'
import { Button, IconButton } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Combobox } from '@/features/items/components/Combobox'
import { useLabelKeys } from '@/features/items/queries'
import { cn } from '@/lib/utils'
import { addField, FIELD_META, FIELD_NAMES, hasField, removeField, titleRequired, type DraftErrors, type FieldName, type RuleDraft, type ScalarField } from './draft'
import { ExprEditor } from './editor/ExprEditor'
import { ExprErrorText } from './editor/ExprField'
import type { ExprCompletionDeps } from './editor/expr-lang'
import { composeLabels, newRowId, parseLabels, type LabelRow } from './labels-expr'

interface FieldsEditorProps {
  draft: RuleDraft
  set: (fn: (d: RuleDraft) => RuleDraft) => void
  errors: DraftErrors
  completions: ExprCompletionDeps
}

/** FieldsEditor: one row per item field the rule sets, each an expression; labels are key → expression rows. */
export function FieldsEditor({ draft, set, errors, completions }: FieldsEditorProps) {
  const absent = FIELD_NAMES.filter((n) => !hasField(draft, n))
  const present = FIELD_NAMES.filter((n) => hasField(draft, n))
  return (
    <div className="flex flex-col gap-3">
      {present.length === 0 && <p className="rounded-md border border-dashed border-default px-3 py-4 text-center text-[13px] text-muted">No fields yet. Add the fields this rule should set.</p>}
      {present.map((name) =>
        name === 'labels' ? (
          <LabelsGroup key="labels" draft={draft} set={set} errors={errors} completions={completions} />
        ) : (
          <ScalarRow key={name} name={name} draft={draft} set={set} error={errors.fields[name]} completions={completions} />
        ),
      )}
      {absent.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="md" className="self-start pointer-coarse:h-11">
              <Plus aria-hidden="true" /> Add field
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-80 w-64 overflow-y-auto">
            <DropdownMenuLabel>Item fields</DropdownMenuLabel>
            {absent.map((n) => (
              <DropdownMenuItem key={n} onSelect={() => set((d) => addField(d, n))}>
                <span className="text-primary">{FIELD_META[n].label}</span>
                <span className="ml-auto truncate pl-3 text-micro text-muted">{FIELD_META[n].hint}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}

function FieldLabel({ id, name, children }: { id: string; name: FieldName; children?: React.ReactNode }) {
  return (
    <div className="flex min-h-7 items-center gap-2">
      <span id={id} className="text-meta text-secondary">
        {FIELD_META[name].label}
      </span>
      <code className="font-mono text-micro text-muted">{name}</code>
      <span className="ml-auto flex items-center gap-1">{children}</span>
    </div>
  )
}

function ScalarRow({ name, draft, set, error, completions }: { name: ScalarField; draft: RuleDraft; set: FieldsEditorProps['set']; error?: { message: string; position?: number }; completions: ExprCompletionDeps }) {
  const id = React.useId()
  const value = draft.fields[name] ?? ''
  const locked = name === 'title' && titleRequired(draft)
  return (
    <div data-field={name} className="rounded-md border border-subtle bg-surface p-2.5">
      <FieldLabel id={`${id}-l`} name={name}>
        {!locked && <IconButton label={`Remove ${FIELD_META[name].label.toLowerCase()}`} icon={<X />} size="icon-sm" tooltip={false} className="pointer-coarse:size-11" onClick={() => set((d) => removeField(d, name))} />}
      </FieldLabel>
      <ExprEditor
        value={value}
        onChange={(v) => set((d) => ({ ...d, fields: { ...d.fields, [name]: v } }))}
        labelledBy={`${id}-l`}
        describedBy={error ? `${id}-e` : `${id}-h`}
        invalid={!!error}
        errorAt={error?.position}
        placeholder={FIELD_META[name].placeholder}
        completions={completions}
        className="mt-1"
      />
      {error ? (
        <div className="mt-1.5">
          <ExprErrorText id={`${id}-e`} problem={error} text={value} />
        </div>
      ) : (
        <p id={`${id}-h`} className="mt-1 text-micro text-muted">
          {FIELD_META[name].hint}
          {name === 'title' && locked && ' · required'}
        </p>
      )}
    </div>
  )
}

function LabelsGroup({ draft, set, errors, completions }: FieldsEditorProps) {
  const id = React.useId()
  const { list: keys } = useLabelKeys()
  const labels = draft.labels!
  const setRows = (fn: (rows: LabelRow[]) => LabelRow[]) => set((d) => (d.labels?.mode === 'rows' ? { ...d, labels: { mode: 'rows', rows: fn(d.labels.rows) } } : d))
  const asRows = labels.mode === 'expr' ? parseLabels(labels.expr) : null
  const groupError = errors.fields.labels

  return (
    <div data-field="labels" role="group" aria-labelledby={`${id}-l`} className="rounded-md border border-subtle bg-surface p-2.5">
      <FieldLabel id={`${id}-l`} name="labels">
        {labels.mode === 'rows' ? (
          <IconButton
            label="Edit labels as one expression"
            icon={<Braces />}
            size="icon-sm"
            className="pointer-coarse:size-11"
            onClick={() => set((d) => (d.labels?.mode === 'rows' ? { ...d, labels: { mode: 'expr', expr: composeLabels(d.labels.rows).text } } : d))}
          />
        ) : (
          <IconButton
            label={asRows ? 'Edit labels as rows' : 'Only a map literal with fixed keys can be edited as rows'}
            icon={<List />}
            size="icon-sm"
            className="pointer-coarse:size-11"
            disabled={!asRows}
            onClick={() => asRows && set((d) => ({ ...d, labels: { mode: 'rows', rows: asRows } }))}
          />
        )}
        <IconButton label="Remove labels" icon={<X />} size="icon-sm" tooltip={false} className="pointer-coarse:size-11" onClick={() => set((d) => removeField(d, 'labels'))} />
      </FieldLabel>

      {labels.mode === 'expr' ? (
        <>
          <ExprEditor
            value={labels.expr}
            onChange={(v) => set((d) => ({ ...d, labels: { mode: 'expr', expr: v } }))}
            labelledBy={`${id}-l`}
            invalid={!!groupError}
            errorAt={groupError?.position}
            placeholder='{"source": "github"}'
            completions={completions}
            className="mt-1"
          />
          <p className="mt-1 text-micro text-muted">An expression yielding a map of label key → value.</p>
        </>
      ) : (
        <ul aria-label="Labels" className="mt-1 flex flex-col gap-2">
          {labels.rows.map((r, i) => {
            const e = errors.labelRows[r.id]
            const ex = e?.expr
            return (
              <li key={r.id} data-label-row={i + 1} className="flex flex-col gap-1">
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-1.5 sm:grid-cols-[10rem_auto_minmax(0,1fr)_auto]">
                  <Combobox
                    label={`Label ${i + 1} key`}
                    value={r.key}
                    onValueChange={(v) => setRows((rows) => rows.map((x) => (x.id === r.id ? { ...x, key: v } : x)))}
                    onPick={(v) => setRows((rows) => rows.map((x) => (x.id === r.id ? { ...x, key: v } : x)))}
                    options={keys.filter((k) => k.key.startsWith(r.key.trim()) && k.key !== r.key.trim()).map((k) => ({ value: k.key, hint: k.name }))}
                    openOnFocus
                    placeholder="key"
                    aria-invalid={e?.key ? true : undefined}
                    inputClassName="h-8 font-mono text-[13px] pointer-coarse:h-11 pointer-coarse:text-[16px]"
                    className="col-start-1 row-start-1"
                  />
                  <span aria-hidden="true" className="hidden h-8 items-center text-faint sm:col-start-2 sm:row-start-1 sm:flex">
                    <ArrowRight className="size-4" strokeWidth={1.75} />
                  </span>
                  <ExprEditor
                    value={r.expr}
                    onChange={(v) => setRows((rows) => rows.map((x) => (x.id === r.id ? { ...x, expr: v } : x)))}
                    ariaLabel={`Label ${i + 1} value`}
                    invalid={!!ex}
                    errorAt={ex?.position}
                    placeholder="payload.repository"
                    completions={completions}
                    className="col-span-2 col-start-1 row-start-2 sm:col-span-1 sm:col-start-3 sm:row-start-1"
                  />
                  <IconButton
                    label={`Remove label ${i + 1}`}
                    icon={<X />}
                    size="icon"
                    tooltip={false}
                    className="col-start-2 row-start-1 pointer-coarse:size-11 sm:col-start-4"
                    onClick={() => setRows((rows) => rows.filter((x) => x.id !== r.id))}
                  />
                </div>
                {e?.key && <p className={cn('text-meta font-normal text-urgent-fg')}>{e.key}</p>}
                {ex && <ExprErrorText problem={ex} text={r.expr} />}
              </li>
            )
          })}
        </ul>
      )}
      {labels.mode === 'rows' && (
        <Button size="sm" variant="ghost" className="mt-2 pointer-coarse:h-11" onClick={() => setRows((rows) => [...rows, { id: newRowId(), key: '', expr: '' }])}>
          <Plus aria-hidden="true" /> Add label
        </Button>
      )}
      {groupError && labels.mode === 'rows' && <p className="mt-1.5 text-meta font-normal text-urgent-fg">{groupError.message}</p>}
      {groupError && labels.mode === 'expr' && (
        <div className="mt-1.5">
          <ExprErrorText problem={groupError} text={labels.expr} />
        </div>
      )}
    </div>
  )
}
