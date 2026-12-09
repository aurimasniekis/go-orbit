import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Check, ChevronDown, CircleAlert, FlaskConical, Inbox, LoaderCircle, Play, X } from 'lucide-react'
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Chip, type ChipTone } from '@/components/ui/chip'
import { Textarea } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { CodeBlock } from '@/components/ui/code-block'
import { announce } from '@/lib/announce'
import { errorMessage } from '@/lib/api/client'
import { formatDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import { eventQuery, recentEventsQuery, type DryRunResult, type FieldOutcome } from './api'
import { FIELD_META, FIELD_NAMES, type FieldName, type RuleDraft } from './draft'
import { ExprErrorText } from './editor/ExprField'
import { ItemPreviewRow } from './ItemPreviewRow'
import { composeLabels, placeInLabels } from './labels-expr'
import { OutcomeChip } from './OutcomeChip'
import { eventText, type PastedResult } from './pasted'
import { splitAt } from './errors'
import { subjectMatches } from './subject'
import type { LabState } from './useRuleLab'

const OUTCOME_META: Record<DryRunResult['outcome'], { label: string; tone: ChipTone }> = {
  would_create: { label: 'Would create an item', tone: 'location' },
  would_update: { label: 'Would update an item', tone: 'location' },
  skipped: { label: 'Would skip', tone: 'neutral' },
  error: { label: 'Would fail', tone: 'urgent' },
  no_match: { label: 'Not for this rule', tone: 'time' },
}

const PICK_NONE = '__none__'

interface DryRunPanelProps {
  draft: RuleDraft
  lab: LabState
  parsed: PastedResult
  runnable: boolean
  localOk: boolean
  eventText: string
  setEventText: (t: string) => void
  /** Log id of the event loaded from the log, if any. */
  pickedId: string | undefined
  setPickedId: (id: string | undefined) => void
  live: boolean
  setLive: (on: boolean) => void
  onRun: () => void
}

/** DryRunPanel tries the unsaved draft on an event (pasted, or from the log) and shows what the rule would do. Nothing is written. */
export function DryRunPanel(p: DryRunPanelProps) {
  const id = React.useId()
  const showResult = p.lab.result && p.parsed.ok
  return (
    <section aria-labelledby={`${id}-h`} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h3 id={`${id}-h`} className="flex items-center gap-2 text-section text-primary">
          <FlaskConical className="size-4 text-accent-fg" strokeWidth={1.75} aria-hidden="true" /> Dry run
        </h3>
        <span className="text-meta font-normal text-muted">Tries this draft on an event. Nothing is saved.</span>
      </div>

      <EventSource {...p} />

      <div className="flex flex-wrap items-center gap-3">
        <span className="flex min-h-11 items-center gap-2">
          <Switch id={`${id}-live`} checked={p.live} onCheckedChange={p.setLive} />
          <label htmlFor={`${id}-live`} className="text-[13px] text-secondary">
            Live
          </label>
        </span>
        <span className="text-meta font-normal text-muted">{p.live ? 'Runs again as you edit.' : 'Runs when you press Run.'}</span>
        <Button size="md" variant={p.live ? 'secondary' : 'primary'} className="ml-auto pointer-coarse:h-11" onClick={p.onRun} disabled={!p.runnable || p.lab.running}>
          {p.lab.running ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Play aria-hidden="true" />} Run
        </Button>
      </div>
      {!p.localOk && p.parsed.ok && <p className="text-meta font-normal text-muted">Fix the marked fields in the rule to run it.</p>}

      <div aria-live="polite" className="flex flex-col gap-4">
        {p.lab.error && (
          <p role="alert" className="rounded-md border border-urgent/30 bg-urgent-soft px-3 py-2 text-[13px] text-urgent-fg">
            {p.lab.error}
          </p>
        )}
        {p.lab.eventError && (
          <p role="alert" className="rounded-md border border-urgent/30 bg-urgent-soft px-3 py-2 text-[13px] text-urgent-fg">
            The server refused the event: {p.lab.eventError}
          </p>
        )}
        {showResult && <Result result={p.lab.result!} draft={p.draft} stale={p.lab.stale} />}
        {!showResult && !p.lab.error && (
          <p className="rounded-md border border-dashed border-default px-3 py-6 text-center text-[13px] text-muted">
            {p.parsed.ok ? 'Run the draft to see what it would do.' : 'Pick a recent event or paste one to see what this rule would do.'}
          </p>
        )}
      </div>
    </section>
  )
}

function EventSource({ draft, eventText: text, setEventText, parsed, pickedId, setPickedId }: DryRunPanelProps) {
  const qc = useQueryClient()
  const recent = useQuery(recentEventsQuery)
  const [loading, setLoading] = React.useState(false)
  const [truncated, setTruncated] = React.useState(false)
  const id = React.useId()
  const items = recent.data ?? []
  const subject = draft.subject.trim()

  const pick = async (logId: string) => {
    if (logId === PICK_NONE) return
    setLoading(true)
    try {
      const d = await qc.fetchQuery(eventQuery(logId))
      setEventText(eventText(d))
      setPickedId(logId)
      setTruncated(d.payload_truncated)
    } catch (e) {
      announce(errorMessage(e), 'error')
    } finally {
      setLoading(false)
    }
  }

  const err = parsed.ok || !text.trim() ? undefined : parsed
  const at = err?.position != null ? splitAt(text, err.position) : undefined

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-col gap-1.5">
        <span id={`${id}-pick`} className="text-meta text-secondary">
          Event
        </span>
        <Select value={pickedId ?? PICK_NONE} onValueChange={(v) => void pick(v)} disabled={loading}>
          <SelectTrigger aria-labelledby={`${id}-pick`} className="w-full">
            <SelectValue placeholder="Pick a recent event" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={PICK_NONE}>{items.length ? 'Pick a recent event…' : 'No events received yet'}</SelectItem>
            {items.map((e) => (
              <SelectItem key={e.id} value={e.id}>
                <span className="font-mono text-[12px]">{e.subject}</span>
                <span className="ml-2 text-micro text-muted">
                  {formatDateTime(e.received_at)}
                  {subject && !subjectMatches(subject, e.subject) ? ' · other subject' : ''}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-json`} className="text-meta text-secondary">
          Event JSON
        </label>
        <Textarea
          id={`${id}-json`}
          mono
          minRows={6}
          maxRows={16}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          value={text}
          aria-invalid={err ? true : undefined}
          aria-describedby={`${id}-v`}
          placeholder={'{\n  "subject": "evt.github.pr.review_requested",\n  "type": "github.pr.review_requested.v1",\n  "payload": {}\n}'}
          onChange={(e) => {
            setEventText(e.target.value)
            setPickedId(undefined)
            setTruncated(false)
          }}
          className="text-[12px] leading-5 pointer-coarse:text-[16px]"
        />
        <div id={`${id}-v`} className="min-h-4 text-meta font-normal">
          {err ? (
            <span className="flex flex-col gap-1 text-urgent-fg">
              {at && (
                <code className="block overflow-x-auto rounded-sm bg-urgent-soft px-2 py-1 font-mono text-[12px] whitespace-pre text-secondary" aria-hidden="true">
                  {at.before.split('\n').pop()!.slice(-40)}
                  <mark className="rounded-xs bg-urgent/30 text-primary underline decoration-urgent decoration-2 underline-offset-2">{at.at === '\n' || !at.at ? ' ' : at.at}</mark>
                  {at.after.split('\n')[0]!.slice(0, 30)}
                </code>
              )}
              <span role="alert" data-testid="event-error">
                {err.message}
              </span>
            </span>
          ) : parsed.ok ? (
            <span className="inline-flex flex-wrap items-center gap-1.5 text-muted">
              <Check className="size-3.5 text-location-fg" strokeWidth={1.75} aria-hidden="true" />
              <code className="font-mono text-secondary">{parsed.event.subject}</code>
              {subject && !subjectMatches(subject, parsed.event.subject) && <span className="text-time-fg">· does not match the rule’s subject</span>}
              {truncated && <span className="text-time-fg">· the logged payload was truncated</span>}
            </span>
          ) : (
            <span className="text-muted">Paste an event with a subject and a payload.</span>
          )}
        </div>
      </div>
    </div>
  )
}

function Verdict({ ok, children }: { ok: boolean | null; children: React.ReactNode }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5', ok === true ? 'text-location-fg' : ok === false ? 'text-urgent-fg' : 'text-muted')}>
      {ok === true ? <Check className="size-3.5" strokeWidth={2} aria-hidden="true" /> : ok === false ? <X className="size-3.5" strokeWidth={2} aria-hidden="true" /> : null}
      {children}
    </span>
  )
}

function Row({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 px-3 py-2 text-[13px] leading-5">
      <dt className="text-meta text-muted">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  )
}

const show = (v: unknown) => (v === undefined ? '—' : JSON.stringify(v))

function Result({ result: r, draft, stale }: { result: DryRunResult; draft: RuleDraft; stale: boolean }) {
  const [raw, setRaw] = React.useState(false)
  const meta = OUTCOME_META[r.outcome]
  const names = FIELD_NAMES.filter((n) => r.fields[n] !== undefined)
  return (
    <div data-testid="dry-run-result" className={cn('flex flex-col gap-4 transition-opacity', stale && 'opacity-60')}>
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone={meta.tone} dot>
          {meta.label}
        </Chip>
        {r.reason && <span className="text-[13px] text-secondary">{r.reason}</span>}
        {stale && <span className="text-micro text-muted">· for an earlier draft</span>}
      </div>
      {r.already_handled && (
        <p className="flex items-center gap-2 text-meta font-normal text-time-fg">
          <OutcomeChip outcome="duplicate" /> The saved rule already handled this event id; a redelivery would change nothing.
        </p>
      )}

      <dl className="divide-y divide-subtle overflow-hidden rounded-md border border-subtle bg-canvas">
        <Row label="Subject">
          <Verdict ok={r.subject_match}>{r.subject_match ? 'Matches' : 'Does not match the filter'}</Verdict>
        </Row>
        <Row label="When">
          {r.when_error ? (
            <ExprErrorText problem={r.when_error} text={draft.when} />
          ) : r.when === null ? (
            <Verdict ok={null}>{draft.when.trim() ? 'Not evaluated' : 'Always (no condition)'}</Verdict>
          ) : (
            <Verdict ok={r.when}>
              <code className="font-mono">{String(r.when)}</code>
            </Verdict>
          )}
        </Row>
        {r.target && (
          <Row label="Target">
            {r.target.error ? (
              <ExprErrorText problem={r.target.error} text={draft.targetExpr} />
            ) : (
              <span className="flex flex-wrap items-center gap-2">
                <code className="font-mono text-[12px] text-primary">{show(r.target.value)}</code>
                {r.target.found && r.target.item_id ? (
                  <Link to="/today" search={{ item: r.target.item_id }} className="inline-flex min-h-6 items-center text-accent-fg hover:underline pointer-coarse:min-h-11">
                    Found {r.target.item_id}
                  </Link>
                ) : (
                  <Verdict ok={false}>No item found</Verdict>
                )}
              </span>
            )}
          </Row>
        )}
      </dl>

      {names.length > 0 && (
        <section aria-label="Computed fields" className="flex flex-col gap-2">
          <h4 className="text-meta text-muted">Fields</h4>
          <dl className="divide-y divide-subtle overflow-hidden rounded-md border border-subtle bg-canvas">
            {names.map((n) => (
              <Row key={n} label={<span title={n}>{FIELD_META[n].label}</span>}>
                <FieldValue name={n} out={r.fields[n]!} draft={draft} />
              </Row>
            ))}
          </dl>
        </section>
      )}

      {r.item && (
        <section aria-label="Item preview" className="flex flex-col gap-2">
          <h4 className="flex items-center gap-2 text-meta text-muted">
            {r.outcome === 'would_update' ? 'The item after the change' : 'The new item'}
            {!r.item.triaged && (
              <Chip icon={Inbox} className="ml-auto">
                Inbox
              </Chip>
            )}
          </h4>
          <ItemPreviewRow preview={r.item} />
          {r.item.validation_error && (
            <p role="alert" className="flex items-start gap-2 text-meta font-normal text-urgent-fg">
              <CircleAlert className="mt-px size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              Saving would fail: {r.item.validation_error}
            </p>
          )}
        </section>
      )}

      <div>
        <button
          type="button"
          aria-expanded={raw}
          onClick={() => setRaw((x) => !x)}
          className="inline-flex min-h-8 items-center gap-1.5 rounded-sm text-meta text-muted hover:text-primary focus-visible:ring-[3px] focus-visible:ring-accent/25 focus-visible:outline-none pointer-coarse:min-h-11"
        >
          <ChevronDown className={cn('size-3.5 transition-transform duration-150', raw && 'rotate-180')} strokeWidth={1.75} aria-hidden="true" />
          Raw result
        </button>
        {raw && (
          <div className="mt-2">
            <CodeBlock caption="dry-run · JSON" code={JSON.stringify(r, null, 2)} copyLabel="Copy result" />
          </div>
        )}
      </div>
    </div>
  )
}

function FieldValue({ name, out, draft }: { name: FieldName; out: FieldOutcome; draft: RuleDraft }) {
  if (out.error) {
    // A labels error points into the composed map: show it on the row it belongs to.
    if (name === 'labels' && draft.labels?.mode === 'rows') {
      const composed = composeLabels(draft.labels.rows)
      const place = placeInLabels(composed, out.error.position)
      const row = place.part !== 'group' ? draft.labels.rows.find((r) => r.id === place.rowId) : undefined
      if (row && place.part === 'expr') return <ExprErrorText problem={{ message: `${row.key}: ${out.error.message}`, position: place.offset }} text={row.expr} />
    }
    const text = name === 'labels' ? (draft.labels?.mode === 'expr' ? draft.labels.expr : '') : (draft.fields[name] ?? '')
    return <ExprErrorText problem={out.error} text={text} />
  }
  if (out.value === null || out.value === undefined) return <span className="text-muted">nil · left unset</span>
  return <code className="font-mono text-[12px] break-all whitespace-pre-wrap text-primary">{typeof out.value === 'string' ? JSON.stringify(out.value) : JSON.stringify(out.value, null, 1).replace(/\n\s*/g, ' ')}</code>
}
