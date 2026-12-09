import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useBlocker } from '@tanstack/react-router'
import { FlaskConical, Lock, Trash2 } from 'lucide-react'
import * as React from 'react'
import { Button, IconButton } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { ErrorState, Skeleton } from '@/components/ui/feedback'
import { Sheet, SheetContent } from '@/components/ui/sheet'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { announce } from '@/lib/announce'
import { ApiError, errorMessage } from '@/lib/api/client'
import { useIsMobile, useMediaQuery } from '@/lib/platform'
import { can, useSession } from '@/lib/session'
import { cn } from '@/lib/utils'
import { createRule, deleteRule, eventQuery, pulseKeys, ruleQuery, rulesQuery, updateRule, type Rule } from './api'
import { checkDraft, draftFromRule, draftToInput, duplicateDraft, emptyDraft, hasErrors, LABEL_KEY_RE, mergeErrors, noErrors, sameRule, type DraftErrors, type RuleDraft } from './draft'
import { DryRunPanel } from './DryRunPanel'
import type { ExprCompletionDeps } from './editor/expr-lang'
import { errorsFromApi } from './errors'
import { eventText as logEventText } from './pasted'
import { RuleForm } from './RuleForm'
import type { PulseSearch } from './search'
import { templateById, templateDraft } from './templates'
import { useRuleLab } from './useRuleLab'

interface RuleSheetProps {
  search: PulseSearch
  onClose: () => void
  /** A new rule was saved: show it under its id. */
  onCreated: (id: string) => void
}

/**
 * RuleSheet is the rule editor: a wide right sheet (full height on phones),
 * opened by ?rule=<id> or ?rule=new. On wide screens the dry run sits beside
 * the form; otherwise it is a tab.
 */
export function RuleSheet({ search, onClose, onCreated }: RuleSheetProps) {
  const open = !!search.rule
  const wide = useMediaQuery('(min-width: 1280px)')
  const mobile = useIsMobile()
  const [showDry, setShowDry] = React.useState(true)
  const side = wide && showDry
  const key = `${search.rule}|${search.template ?? ''}|${search.from ?? ''}`
  const rules = useQuery({ ...rulesQuery, enabled: open })
  const qc = useQueryClient()
  // The dry-run event outlives the editor body (which remounts when a new rule gets its id).
  const [eventText, setEventText] = React.useState('')
  const [pickedId, setPickedId] = React.useState<string>()
  const [live, setLive] = React.useState(true)
  React.useEffect(() => {
    if (!open) {
      setEventText('')
      setPickedId(undefined)
    }
  }, [open])
  React.useEffect(() => {
    const t = templateById(search.template)
    if (t) {
      setEventText(t.sample)
      setPickedId(undefined)
    }
  }, [search.template])
  // "Use in dry run" from the event log: load that event.
  React.useEffect(() => {
    if (!search.try) return
    let gone = false
    qc.fetchQuery(eventQuery(search.try)).then(
      (d) => {
        if (gone) return
        setEventText(logEventText(d))
        setPickedId(search.try)
      },
      (e) => announce(errorMessage(e), 'error'),
    )
    return () => {
      gone = true
    }
  }, [search.try, qc])
  const lab: LabProps = { eventText, setEventText, pickedId, setPickedId, live, setLive }
  const name = search.rule === 'new' ? 'New rule' : (rules.data?.find((r) => r.id === search.rule)?.name ?? 'Rule')

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        title={name}
        description={search.rule === 'new' ? 'Turn matching Pulse events into items.' : undefined}
        width={side ? 1180 : 640}
        className={cn(mobile && 'h-[min(96dvh,calc(var(--visual-height,100dvh)-8px))] max-h-none', 'transition-[width] duration-200 ease-orbit')}
        bodyClassName="flex min-h-0 flex-col p-0"
        actions={
          wide && (
            <IconButton
              label={showDry ? 'Hide dry run' : 'Show dry run'}
              icon={<FlaskConical />}
              size="icon-sm"
              aria-pressed={showDry}
              className={cn(showDry && 'bg-accent-soft text-accent-fg')}
              onClick={() => setShowDry((x) => !x)}
            />
          )
        }
      >
        {open && <Body key={key} search={search} side={side} lab={lab} onClose={onClose} onCreated={onCreated} />}
      </SheetContent>
    </Sheet>
  )
}

interface LabProps {
  eventText: string
  setEventText: (t: string) => void
  pickedId: string | undefined
  setPickedId: (id: string | undefined) => void
  live: boolean
  setLive: (on: boolean) => void
}

function Body({ search, side, lab, onClose, onCreated }: { search: PulseSearch; side: boolean; lab: LabProps; onClose: () => void; onCreated: (id: string) => void }) {
  const { data: s } = useSession()
  const isNew = search.rule === 'new'
  const rule = useQuery({ ...ruleQuery(search.rule!), enabled: !isNew })
  const rules = useQuery(rulesQuery)
  if (!can(s, 'automations.manage'))
    return (
      <p className="flex items-start gap-2 px-5 py-4 text-[13px] leading-5 text-muted">
        <Lock className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" /> Pulse rules need the automations.manage permission.
      </p>
    )
  if (!isNew) {
    if (rule.isPending)
      return (
        <div className="flex flex-col gap-3 p-5" aria-busy="true">
          <Skeleton className="h-10 rounded-md" />
          <Skeleton className="h-24 rounded-md" />
          <Skeleton className="h-40 rounded-md" />
        </div>
      )
    if (rule.isError)
      return rule.error instanceof ApiError && rule.error.status === 404 ? (
        <p className="px-5 py-6 text-[13px] text-muted">This rule no longer exists. It may have been deleted.</p>
      ) : (
        <ErrorState title="Could not load this rule" error={rule.error} onRetry={() => void rule.refetch()} className="py-10" />
      )
  }
  if (isNew && search.from && rules.isPending) return <Skeleton className="m-5 h-40 rounded-md" />
  const source = isNew && search.from ? rules.data?.find((r) => r.id === search.from) : undefined
  const template = templateById(search.template)
  const initial = !isNew ? draftFromRule(rule.data!) : source ? duplicateDraft(source) : template ? templateDraft(template) : emptyDraft()
  return <Editor base={isNew ? undefined : rule.data!} latest={rule.data} initial={initial} startOnDryRun={!!search.try} side={side} lab={lab} onClose={onClose} onCreated={onCreated} />
}

interface EditorProps {
  base: Rule | undefined
  latest: Rule | undefined
  initial: RuleDraft
  startOnDryRun: boolean
  side: boolean
  lab: LabProps
  onClose: () => void
  onCreated: (id: string) => void
}

function Editor({ base: loaded, latest, initial: firstDraft, startOnDryRun, side, lab: labProps, onClose, onCreated }: EditorProps) {
  const qc = useQueryClient()
  const [base, setBase] = React.useState(loaded)
  const [initial, setInitial] = React.useState(firstDraft)
  const [draft, setDraft] = React.useState(firstDraft)
  const set = React.useCallback((fn: (d: RuleDraft) => RuleDraft) => setDraft(fn), [])
  const [submitted, setSubmitted] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [saveErrors, setSaveErrors] = React.useState<{ key: string; errors: DraftErrors }>()
  const [formError, setFormError] = React.useState<string>()
  const [conflict, setConflict] = React.useState(false)
  const [deleting, setDeleting] = React.useState(false)
  const [tab, setTab] = React.useState(startOnDryRun ? 'dry' : 'rule')
  const { eventText, setEventText, pickedId, setPickedId, live, setLive } = labProps
  const allowNav = React.useRef(false)

  const dirty = !sameRule(draft, initial)
  const lab = useRuleLab(draft, eventText, live)
  const draftKey = JSON.stringify(draftToInput(draft).input)
  const completions = React.useMemo<ExprCompletionDeps>(() => ({ payload: () => (lab.parsed.ok ? lab.parsed.event.payload : undefined) }), [lab.parsed])
  const completionsRef = React.useRef(completions)
  React.useEffect(() => {
    completionsRef.current = completions
  })
  const stableCompletions = React.useMemo<ExprCompletionDeps>(() => ({ payload: () => completionsRef.current.payload() }), [])

  // Local problems show after a save attempt; the subject and label keys say so as soon as they are typed.
  const local = checkDraft(draft)
  const shown: DraftErrors = submitted
    ? local
    : {
        ...noErrors(),
        subject: draft.subject.trim() ? local.subject : undefined,
        labelRows: Object.fromEntries(
          Object.entries(local.labelRows)
            .filter(([id]) => {
              const row = draft.labels?.mode === 'rows' ? draft.labels.rows.find((r) => r.id === id) : undefined
              return !!row?.key.trim() && !LABEL_KEY_RE.test(row.key.trim())
            })
            .map(([id, r]) => [id, { key: r.key }]),
        ),
      }
  const server = saveErrors?.key === draftKey ? mergeErrors(lab.state.issues ?? noErrors(), saveErrors.errors) : lab.state.issues
  const errors = mergeErrors(shown, server)

  const changedElsewhere = !!base && !!latest && latest.revision > base.revision

  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => {
      if (allowNav.current || !dirty) return false
      const cur = (current.search as PulseSearch).rule
      return current.pathname !== next.pathname || (next.search as PulseSearch).rule !== cur
    },
    enableBeforeUnload: () => dirty && !allowNav.current,
    withResolver: true,
  })

  const save = async () => {
    setSubmitted(true)
    setFormError(undefined)
    if (hasErrors(local)) {
      announce('Fix the marked fields first.', 'error')
      return
    }
    const { input, labels } = draftToInput(draft)
    const key = JSON.stringify(input)
    setBusy(true)
    try {
      const saved = base ? await updateRule(base, input) : await createRule(input)
      qc.setQueryData(pulseKeys.rule(saved.id), saved)
      qc.setQueryData<Rule[]>(pulseKeys.ruleList, (old) => (old ? (old.some((r) => r.id === saved.id) ? old.map((r) => (r.id === saved.id ? saved : r)) : [...old, saved]) : old))
      void qc.invalidateQueries({ queryKey: pulseKeys.rules })
      void qc.invalidateQueries({ queryKey: pulseKeys.status })
      setBase(saved)
      setInitial(draft)
      setSaveErrors(undefined)
      setConflict(false)
      setSubmitted(false)
      announce(base ? 'Rule saved.' : `Rule ${saved.name} created.`, 'success')
      if (!base) {
        allowNav.current = true
        onCreated(saved.id)
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 412) setConflict(true)
      else {
        const mapped = errorsFromApi(e, labels)
        if (mapped) {
          setSaveErrors({ key, errors: mapped })
          announce('The server found problems; they are marked on the fields.', 'error')
        } else setFormError(errorMessage(e))
      }
    } finally {
      setBusy(false)
    }
  }

  const loadLatest = async () => {
    if (!base) return
    const fresh = await qc.fetchQuery({ ...ruleQuery(base.id), staleTime: 0 })
    const d = draftFromRule(fresh)
    setBase(fresh)
    setInitial(d)
    setDraft(d)
    setConflict(false)
    setSaveErrors(undefined)
  }

  const remove = async () => {
    if (!base) return
    try {
      await deleteRule(base)
    } catch (e) {
      announce(errorMessage(e), 'error')
      throw e
    }
    qc.setQueryData<Rule[]>(pulseKeys.ruleList, (old) => old?.filter((r) => r.id !== base.id))
    void qc.invalidateQueries({ queryKey: pulseKeys.rules })
    void qc.invalidateQueries({ queryKey: pulseKeys.status })
    announce(`Rule ${base.name} deleted.`, 'success')
    allowNav.current = true
    onClose()
  }

  const form = (
    <div className="flex flex-col gap-5">
      {(conflict || changedElsewhere) && (
        <div role="alert" className="flex flex-col gap-2 rounded-md border border-time/30 bg-time-soft px-3 py-2.5 text-[13px] leading-5 text-time-fg sm:flex-row sm:items-center">
          <span className="flex-1">
            {conflict ? 'This rule was changed elsewhere after you opened it, so your save was refused.' : 'This rule was changed elsewhere. Saving now would be refused.'} Load the latest version to continue (your edits here are dropped).
          </span>
          <Button size="md" onClick={() => void loadLatest()} className="self-start pointer-coarse:h-11">
            Load latest
          </Button>
        </div>
      )}
      <RuleForm draft={draft} set={set} errors={errors} completions={stableCompletions} durableName={base?.subject === draft.subject.trim() ? base.durable_name : undefined} checking={lab.state.checking && !!draft.when.trim()} onSubmit={() => void save()} />
      {formError && (
        <p role="alert" className="text-[13px] text-urgent-fg">
          {formError}
        </p>
      )}
    </div>
  )
  const dry = (
    <DryRunPanel
      draft={draft}
      lab={lab.state}
      parsed={lab.parsed}
      runnable={lab.runnable}
      localOk={lab.localOk}
      eventText={eventText}
      setEventText={setEventText}
      pickedId={pickedId}
      setPickedId={setPickedId}
      live={live}
      setLive={setLive}
      onRun={lab.run}
    />
  )

  return (
    <>
      {side ? (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1fr)] border-t border-subtle">
          <div className="min-h-0 overflow-y-auto overscroll-contain px-5 pt-4 pb-6">{form}</div>
          <div className="min-h-0 overflow-y-auto overscroll-contain border-l border-subtle bg-canvas/40 px-5 pt-4 pb-6">{dry}</div>
        </div>
      ) : (
        <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
          <TabsList className="shrink-0 px-5">
            <TabsTrigger value="rule" className="pointer-coarse:h-11">
              Rule
            </TabsTrigger>
            <TabsTrigger value="dry" className="pointer-coarse:h-11">
              Dry run
              {lab.state.result && lab.parsed.ok && <span aria-hidden="true" className={cn('size-1.5 rounded-full', lab.state.result.outcome.startsWith('would') ? 'bg-location' : lab.state.result.outcome === 'error' ? 'bg-urgent' : 'bg-faint')} />}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="rule" forceMount hidden={tab !== 'rule'} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-4 pb-6">
            {form}
          </TabsContent>
          <TabsContent value="dry" forceMount hidden={tab !== 'dry'} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-4 pb-6">
            {dry}
          </TabsContent>
        </Tabs>
      )}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-subtle px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {base && (
          <Button variant="ghost" size="lg" className="text-urgent-fg hover:text-urgent-fg max-sm:px-3" onClick={() => setDeleting(true)}>
            <Trash2 aria-hidden="true" /> Delete
          </Button>
        )}
        <span className="ml-auto text-micro text-muted max-sm:hidden">{dirty ? 'Unsaved changes' : base ? 'Saved' : ''}</span>
        <Button size="lg" onClick={onClose} className="max-sm:ml-auto">
          {dirty || !base ? 'Cancel' : 'Close'}
        </Button>
        <Button size="lg" variant="primary" type="submit" form="pulse-rule-form" disabled={busy || (!!base && !dirty)}>
          {busy ? 'Saving…' : base ? 'Save rule' : 'Create rule'}
        </Button>
      </div>

      {base && (
        <ConfirmDialog
          open={deleting}
          onOpenChange={setDeleting}
          title={`Delete ${base.name}?`}
          description="The rule stops at once. Items it created stay, and its event log rows stay until they are pruned."
          confirmLabel="Delete rule"
          tone="danger"
          onConfirm={remove}
        />
      )}
      <ConfirmDialog
        open={blocker.status === 'blocked'}
        onOpenChange={(o) => !o && !allowNav.current && blocker.status === 'blocked' && blocker.reset()}
        title="Discard unsaved changes?"
        description="Your changes to this rule have not been saved."
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        tone="danger"
        onConfirm={() => {
          allowNav.current = true
          if (blocker.status === 'blocked') blocker.proceed()
        }}
      />
    </>
  )
}
