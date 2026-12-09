import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronRight, Copy, Ellipsis, FilePlus2, GitPullRequest, Package, Pencil, Plus, Trash2, Zap } from 'lucide-react'
import * as React from 'react'
import { Badge } from '@/components/ui/badge'
import { Button, IconButton } from '@/components/ui/button'
import { Chip } from '@/components/ui/chip'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { ErrorState, Skeleton } from '@/components/ui/feedback'
import { Switch } from '@/components/ui/switch'
import { announce } from '@/lib/announce'
import { ApiError, errorMessage } from '@/lib/api/client'
import { cn } from '@/lib/utils'
import { deleteRule, inputOf, pulseKeys, rulesQuery, statusQuery, updateRule, type Rule } from './api'
import { TEMPLATES, type RuleTemplate } from './templates'

export const ACTION_LABEL: Record<Rule['action'], string> = { create_item: 'Create item', update_item: 'Update item' }

export interface RulesSectionProps {
  onOpen: (id: string) => void
  onNew: (template?: RuleTemplate['id']) => void
  onDuplicate: (id: string) => void
}

/** RulesSection lists your rules with an enabled switch and a `…` menu; with none, it offers the starter templates. */
export function RulesSection({ onOpen, onNew, onDuplicate }: RulesSectionProps) {
  const q = useQuery(rulesQuery)
  const status = useQuery(statusQuery)
  const broken = status.data?.rules.broken ?? {}
  const rules = q.data ?? []
  const enabled = rules.filter((r) => r.enabled).length

  return (
    <section aria-labelledby="pulse-rules" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 id="pulse-rules" className="flex items-center gap-2 text-section text-primary">
          Rules
          {q.data && <Badge shape="count">{rules.length}</Badge>}
        </h2>
        {q.data && rules.length > 0 && (
          <span className="text-meta font-normal text-muted">
            {enabled} of {rules.length} enabled
          </span>
        )}
      </div>
      {q.isPending && (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton className="h-16 rounded-lg" />
          <Skeleton className="h-16 rounded-lg" />
        </div>
      )}
      {q.isError && (
        <div className="rounded-lg border border-subtle bg-surface">
          <ErrorState title="Could not load rules" error={q.error} onRetry={() => void q.refetch()} className="py-10" />
        </div>
      )}
      {q.data && rules.length === 0 && <EmptyRules onNew={onNew} />}
      {q.data && rules.length > 0 && (
        <ul aria-label="Rules" className="divide-y divide-subtle overflow-hidden rounded-lg border border-subtle bg-surface">
          {rules.map((r) => (
            <RuleRow key={r.id} rule={r} broken={broken[r.id]} onOpen={() => onOpen(r.id)} onDuplicate={() => onDuplicate(r.id)} />
          ))}
        </ul>
      )}
    </section>
  )
}

function EmptyRules({ onNew }: { onNew: (template?: RuleTemplate['id']) => void }) {
  return (
    <div className="rounded-lg border border-dashed border-default px-4 py-8 sm:px-8">
      <div className="mx-auto flex max-w-xl flex-col items-center text-center">
        <span className="mb-4 flex size-11 items-center justify-center rounded-xl border border-accent/20 bg-accent-soft text-accent-fg">
          <Zap className="size-5" strokeWidth={1.75} aria-hidden="true" />
        </span>
        <p className="text-item text-primary">No rules yet.</p>
        <p className="mt-1.5 text-[13px] leading-5 text-muted">A rule listens to a Pulse subject and turns matching events into items. Start from scratch or from an example.</p>
        <Button variant="primary" size="lg" className="mt-5" onClick={() => onNew()}>
          <Plus aria-hidden="true" /> New rule
        </Button>
      </div>
      <ul aria-label="Starter templates" className="mx-auto mt-6 grid max-w-2xl gap-2 sm:grid-cols-2">
        {TEMPLATES.map((t) => {
          const Icon = t.id === 'review' ? GitPullRequest : Package
          return (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => onNew(t.id)}
                className="flex h-full min-h-11 w-full items-start gap-3 rounded-lg border border-subtle bg-surface p-3 text-left transition-colors duration-150 ease-orbit hover:border-default hover:bg-surface-hover focus-visible:ring-[3px] focus-visible:ring-accent/25 focus-visible:outline-none"
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-subtle bg-elevated text-secondary">
                  <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-item text-primary">{t.title}</span>
                  <span className="mt-0.5 block text-meta font-normal text-muted">{t.description}</span>
                  <code className="mt-1.5 block truncate font-mono text-micro text-secondary">{t.rule.subject}</code>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function RuleRow({ rule, broken, onOpen, onDuplicate }: { rule: Rule; broken?: string; onOpen: () => void; onDuplicate: () => void }) {
  const qc = useQueryClient()
  const [busy, setBusy] = React.useState(false)
  const [deleting, setDeleting] = React.useState(false)

  const setCached = (fn: (r: Rule) => Rule) => qc.setQueryData<Rule[]>(pulseKeys.ruleList, (old) => old?.map((r) => (r.id === rule.id ? fn(r) : r)))

  // Optimistic: the switch flips at once, the full rule is PUT with If-Match, and a failure flips it back.
  const toggle = async (on: boolean) => {
    setBusy(true)
    await qc.cancelQueries({ queryKey: pulseKeys.ruleList })
    setCached((r) => ({ ...r, enabled: on }))
    try {
      const saved = await updateRule(rule, inputOf(rule, { enabled: on }))
      setCached(() => saved)
      qc.setQueryData(pulseKeys.rule(rule.id), saved)
      announce(on ? `${rule.name} enabled.` : `${rule.name} disabled.`, 'success')
    } catch (e) {
      setCached((r) => ({ ...r, enabled: !on }))
      announce(e instanceof ApiError && e.status === 412 ? `${rule.name} was changed elsewhere. The list has been refreshed; try again.` : errorMessage(e), 'error')
    } finally {
      setBusy(false)
      void qc.invalidateQueries({ queryKey: pulseKeys.rules })
      void qc.invalidateQueries({ queryKey: pulseKeys.status })
    }
  }

  const remove = async () => {
    try {
      await deleteRule(rule)
    } catch (e) {
      announce(errorMessage(e), 'error')
      throw e
    }
    qc.setQueryData<Rule[]>(pulseKeys.ruleList, (old) => old?.filter((r) => r.id !== rule.id))
    void qc.invalidateQueries({ queryKey: pulseKeys.rules })
    void qc.invalidateQueries({ queryKey: pulseKeys.status })
    announce(`Rule ${rule.name} deleted.`, 'success')
  }

  return (
    <li className="group/rule flex items-center gap-1 pr-2 hover:bg-surface-hover" data-rule-id={rule.id}>
      <button
        type="button"
        onClick={onOpen}
        className="flex min-h-[64px] min-w-0 flex-1 items-center gap-3 rounded-md py-3 pl-4 text-left focus-visible:ring-[3px] focus-visible:ring-accent/25 focus-visible:outline-none"
      >
        <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-md border border-subtle bg-elevated', rule.enabled ? 'text-accent-fg' : 'text-faint')}>
          {rule.action === 'create_item' ? <FilePlus2 className="size-4" strokeWidth={1.75} aria-hidden="true" /> : <Pencil className="size-4" strokeWidth={1.75} aria-hidden="true" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className={cn('truncate text-item', rule.enabled ? 'text-primary' : 'text-secondary')}>{rule.name}</span>
            {!rule.enabled && <Chip>Off</Chip>}
            {broken && (
              <Chip tone="urgent" title={broken}>
                Broken
              </Chip>
            )}
          </span>
          <span className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <code className="min-w-0 truncate font-mono text-[12px] text-secondary">{rule.subject}</code>
            <Chip tone={rule.action === 'create_item' ? 'primary' : 'mcp'}>{ACTION_LABEL[rule.action]}</Chip>
          </span>
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted max-sm:hidden" strokeWidth={1.75} aria-hidden="true" />
      </button>
      <Switch checked={rule.enabled} onCheckedChange={(on) => void toggle(on)} disabled={busy} aria-label={`${rule.name} enabled`} className="mx-2" />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label={`More for ${rule.name}`} icon={<Ellipsis />} tooltip={false} className="pointer-coarse:size-11" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem onSelect={onOpen}>
            <Pencil aria-hidden="true" /> Edit
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onDuplicate}>
            <Copy aria-hidden="true" /> Duplicate
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem destructive onSelect={() => setDeleting(true)}>
            <Trash2 aria-hidden="true" /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete ${rule.name}?`}
        description="The rule stops at once. Items it created stay, and its event log rows stay until they are pruned."
        confirmLabel="Delete rule"
        tone="danger"
        onConfirm={remove}
      />
    </li>
  )
}
