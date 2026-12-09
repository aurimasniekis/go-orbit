import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { Lock, Plus, Zap } from 'lucide-react'
import * as React from 'react'
import { PageContainer, PageHeader } from '@/components/shell/PageHeader'
import { Button } from '@/components/ui/button'
import { can, useSession } from '@/lib/session'
import { rulesQuery, statusQuery } from './api'
import { EventSheet } from './EventSheet'
import { EventStream } from './EventStream'
import { RuleSheet } from './RuleSheet'
import { RulesSection } from './RulesSection'
import { cleanSearch, type PulseSearch } from './search'
import { connectionState, StatusCard } from './StatusCard'

export { validatePulseSearch } from './search'

/** PulsePage: connection status, your rules, and the live event stream. Rules open in a wide editor sheet with a dry run. */
export function PulsePage() {
  const { data: s } = useSession()
  const canManage = can(s, 'automations.manage')
  const search = useSearch({ strict: false }) as PulseSearch
  const navigate = useNavigate()
  const rules = useQuery({ ...rulesQuery, enabled: canManage })
  const status = useQuery({ ...statusQuery, enabled: canManage })
  const idle = status.data ? connectionState(status.data) !== 'connected' : false

  const update = React.useCallback(
    (patch: Partial<PulseSearch>, replace = false) =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the same search keys, merged
      void navigate({ to: '/pulse', search: ((prev: PulseSearch) => cleanSearch({ ...prev, ...patch })) as any, replace, resetScroll: false }),
    [navigate],
  )
  const openRule = (rule: string, extra: Partial<PulseSearch> = {}) => update({ rule, template: undefined, from: undefined, try: undefined, event: undefined, ...extra })

  // The palette's "Pulse events" lands on the stream.
  React.useEffect(() => {
    if (search.section !== 'events' || !canManage) return
    const t = setTimeout(() => {
      document.getElementById('pulse-events')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      update({ section: undefined }, true)
    }, 150)
    return () => clearTimeout(t)
  }, [search.section, canManage, update])

  return (
    <PageContainer>
      <PageHeader
        title="Pulse"
        icon={Zap}
        back={{ to: '/more', label: 'More' }}
        description="Turn events from your other systems into items. Orbit also publishes its own events to Pulse."
        actions={
          canManage && (
            <Button variant="primary" size="lg" onClick={() => openRule('new')} className="max-sm:h-11">
              <Plus aria-hidden="true" /> New rule
            </Button>
          )
        }
      />
      {!canManage ? (
        <p className="flex items-start gap-2 rounded-lg border border-subtle bg-surface p-4 text-[13px] leading-5 text-muted">
          <Lock className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          Pulse rules, the event log and the connection status need the automations.manage permission. Ask an admin to grant it.
        </p>
      ) : (
        <div className="flex flex-col gap-8 pb-10">
          <StatusCard rules={rules.data} />
          <RulesSection onOpen={(id) => openRule(id)} onNew={(template) => openRule('new', { template })} onDuplicate={(id) => openRule('new', { from: id })} />
          <EventStream
            filter={{ ruleId: search.by ?? '', outcome: search.outcome ?? '' }}
            setFilter={(f) => update({ ...('ruleId' in f ? { by: f.ruleId || undefined } : {}), ...('outcome' in f ? { outcome: f.outcome || undefined } : {}) }, true)}
            rules={rules.data ?? []}
            selectedId={search.event}
            onOpen={(id) => update({ event: id })}
            idle={idle}
          />
        </div>
      )}
      {canManage && (
        <>
          <RuleSheet search={search} onClose={() => update({ rule: undefined, template: undefined, from: undefined, try: undefined })} onCreated={(id) => update({ rule: id, template: undefined, from: undefined }, true)} />
          <EventSheet id={search.rule ? undefined : search.event} rules={rules.data ?? []} onClose={() => update({ event: undefined })} onOpenRule={(id) => openRule(id)} onTry={(eventId, ruleId) => openRule(ruleId ?? 'new', { try: eventId })} />
        </>
      )}
    </PageContainer>
  )
}
