import * as React from 'react'
import { ApiError, errorMessage } from '@/lib/api/client'
import { dryRun, type DryRunEvent, type DryRunResult, type RuleInput } from './api'
import { checkDraft, draftToInput, FIELD_NAMES, hasErrors, LABEL_KEY_RE, noErrors, type DraftErrors, type RuleDraft } from './draft'
import { errorsFromApi, eventErrorFromApi, placeIssues } from './errors'
import { composeLabels, type ComposedLabels } from './labels-expr'
import { parsePastedEvent } from './pasted'
import { subjectProblem } from './subject'

/**
 * useRuleLab keeps the editor honest while you type. After a short pause it
 * asks the server (POST /pulse/rules/dry-run, which writes nothing) about the
 * current draft:
 *
 * - With "Live" on and a valid event, it runs the real dry run; its result
 *   feeds the dry-run panel and its compile problems the editors.
 * - Otherwise it sends a check-only copy of the draft (blank parts filled in,
 *   a placeholder event) just to learn which expressions do not compile and
 *   where, so positioned errors show up without saving.
 *
 * Every answer is tagged with the draft it was for; an answer for older text
 * is never shown, because its positions would point at the wrong characters.
 */

export const CHECK_SUBJECT = 'evt.check.rule.draft'

/** checkInput is the draft made structurally valid, so only expression problems remain. */
export function checkInput(d: RuleDraft): { input: RuleInput; labels?: ComposedLabels } {
  const fields: Record<string, string> = {}
  let labels: ComposedLabels | undefined
  for (const name of FIELD_NAMES) {
    if (name === 'labels') {
      if (d.labels?.mode === 'expr' && d.labels.expr.trim()) fields.labels = d.labels.expr
      if (d.labels?.mode === 'rows') {
        const rows = d.labels.rows.filter((r) => r.expr.trim()).map((r, i) => ({ ...r, key: LABEL_KEY_RE.test(r.key.trim()) ? r.key.trim() : `k${i}` }))
        if (rows.length) {
          labels = composeLabels(rows)
          fields.labels = labels.text
        }
      }
      continue
    }
    const v = d.fields[name]
    if (v !== undefined && v.trim()) fields[name] = v
  }
  if ((d.action === 'create_item' || d.fallbackCreate) && fields.title === undefined) fields.title = '""'
  if (d.action === 'update_item' && Object.keys(fields).length === 0) fields.triaged = 'nil'
  const input: RuleInput = { name: d.name.trim() || 'Draft', subject: subjectProblem(d.subject) ? CHECK_SUBJECT.replace(/\.draft$/, '.>') : d.subject.trim(), when: d.when.trim() ? d.when : '', action: d.action, fields }
  if (d.action === 'update_item') {
    const expr = d.targetExpr.trim() ? d.targetExpr : 'nil'
    input.target = d.targetBy === 'label' ? { by: 'label', label_key: LABEL_KEY_RE.test(d.targetLabelKey.trim()) ? d.targetLabelKey.trim() : 'k', expr } : { by: d.targetBy, expr }
    input.fallback_create = d.fallbackCreate
  }
  return { input, labels }
}

export interface LabState {
  /** Server findings for the current draft (undefined while unknown). */
  issues: DraftErrors | undefined
  checking: boolean
  result: DryRunResult | undefined
  /** The result is for an older draft or event. */
  stale: boolean
  running: boolean
  /** A failed dry run that is not about a field. */
  error: string | undefined
  /** The server refused the event. */
  eventError: string | undefined
}

interface Answer {
  key: string
  issues?: DraftErrors
  result?: DryRunResult
  error?: string
  eventError?: string
}

export function useRuleLab(draft: RuleDraft, eventText: string, live: boolean, delayMs = 450) {
  const parsed = React.useMemo(() => parsePastedEvent(eventText), [eventText])
  const event: DryRunEvent | undefined = parsed.ok ? parsed.event : undefined
  const localOk = !hasErrors(checkDraft(draft))
  const runnable = localOk && !!event
  const draftKey = JSON.stringify(draftToInput(draft).input)
  const runKey = draftKey + '\u0000' + JSON.stringify(event ?? null)

  const [check, setCheck] = React.useState<Answer>({ key: '' })
  const [run, setRun] = React.useState<Answer & { busy: boolean }>({ key: '', busy: false })
  const latest = React.useRef({ draft, event, runKey, draftKey, runnable })
  React.useEffect(() => {
    latest.current = { draft, event, runKey, draftKey, runnable }
  })

  const doRun = React.useCallback(async (signal?: AbortSignal) => {
    const { draft: d, event: ev, runKey: key, runnable: ok } = latest.current
    if (!ok || !ev) return
    const { input, labels } = draftToInput(d)
    setRun((r) => ({ ...r, busy: true }))
    try {
      const res = await dryRun({ rule: input, event: ev }, signal)
      setRun({ key, busy: false, result: res, issues: placeIssues(res.expressions, labels) })
    } catch (e) {
      if ((e as Error).name === 'AbortError') return
      const issues = errorsFromApi(e, labels)
      const eventError = eventErrorFromApi(e)
      setRun({ key, busy: false, issues, eventError, error: issues || eventError ? undefined : errorMessage(e) })
    }
  }, [])

  React.useEffect(() => {
    const ctl = new AbortController()
    const t = setTimeout(() => {
      if (live && latest.current.runnable) {
        void doRun(ctl.signal)
        return
      }
      const key = latest.current.draftKey
      const { input, labels } = checkInput(latest.current.draft)
      const ev = latest.current.event
      const sample: DryRunEvent = { subject: 'evt.check.rule.draft', ...(ev?.payload !== undefined ? { payload: ev.payload } : {}) }
      dryRun({ rule: input, event: sample }, ctl.signal).then(
        (res) => setCheck({ key, issues: placeIssues(res.expressions, labels) }),
        (e) => {
          if ((e as Error).name === 'AbortError') return
          // A check that cannot run (offline, a server without Pulse routes) must not block anything.
          setCheck({ key, issues: e instanceof ApiError && e.status === 422 ? (errorsFromApi(e, labels) ?? noErrors()) : undefined })
        },
      )
    }, delayMs)
    return () => {
      clearTimeout(t)
      ctl.abort()
    }
  }, [draftKey, runKey, live, delayMs, doRun])

  const runFresh = run.key === runKey
  // Prefer the run's findings when it is for this exact draft; else the check's.
  const issues = runFresh && run.issues ? run.issues : check.key === draftKey ? check.issues : undefined
  const state: LabState = {
    issues,
    checking: check.key !== draftKey && !(runFresh && run.issues),
    result: run.result,
    stale: !!run.result && !runFresh,
    running: run.busy,
    error: runFresh ? run.error : undefined,
    eventError: runFresh ? run.eventError : undefined,
  }
  return { state, parsed, runnable, localOk, run: () => void doRun() }
}
