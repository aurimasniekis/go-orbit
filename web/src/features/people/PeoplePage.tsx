import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { ChevronRight, Plus, Users } from 'lucide-react'
import * as React from 'react'
import { PageContainer, PageHeader } from '@/components/shell/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Chip } from '@/components/ui/chip'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback'
import { Switch } from '@/components/ui/switch'
import { announce } from '@/lib/announce'
import { errorMessage } from '@/lib/api/client'
import { useQueryClient } from '@tanstack/react-query'
import { can, useSession } from '@/lib/session'
import { cn } from '@/lib/utils'
import { hostOf, mentionCountsQuery, peopleKeys, peopleQuery, updatePerson, type Person } from './api'
import { clearNewBotRequest, useNewBotRequested } from './new-bot-store'
import { PersonAvatar } from './PersonAvatar'
import { PersonSheet, type SheetTarget } from './PersonSheet'

import type { PeopleSearch } from './search'

export { validatePeopleSearch, type PeopleSearch } from './search'

/** PeoplePage: everyone and everything you can @mention, humans first, then webhook bots. */
export function PeoplePage() {
  const { data: s } = useSession()
  const canManage = can(s, 'automations.manage')
  const people = useQuery(peopleQuery)
  const counts = useQuery(mentionCountsQuery)
  const navigate = useNavigate()
  const personId = useSearch({ strict: false, select: (x) => (x as PeopleSearch).person })
  const [creating, setCreating] = React.useState(false)
  const requested = useNewBotRequested()

  // The palette's "New bot" lands here with a pending request.
  React.useEffect(() => {
    if (requested) {
      clearNewBotRequest()
      if (canManage) setCreating(true)
    }
  }, [requested, canManage])

  // Once the URL names the new bot, "new" is done. Clearing it earlier would close the sheet for a moment and lose the secret.
  React.useEffect(() => {
    if (personId) setCreating(false)
  }, [personId])

  const setPerson = (id: string | undefined, replace = false) => void navigate({ to: '/people', search: id ? { person: id } : {}, replace })
  // A person in the URL wins over a pending "new": after creating, the sheet moves to the new bot without closing (the secret stays on screen).
  const target: SheetTarget | null = personId ? { kind: 'person', id: personId } : creating ? { kind: 'new' } : null

  const byPerson = new Map((counts.data ?? []).filter((c) => c.person_id).map((c) => [c.person_id!, c.count]))
  const humans = (people.data ?? []).filter((p) => p.kind === 'human')
  const bots = (people.data ?? []).filter((p) => p.kind === 'webhook')

  return (
    <PageContainer>
      <PageHeader
        title="People & bots"
        icon={Users}
        back={{ to: '/more', label: 'More' }}
        description="Everyone and everything you can @mention in an item. Mentioned people are notified; mentioned bots receive the item as signed JSON."
        actions={
          canManage && (
            <Button variant="primary" size="lg" onClick={() => setCreating(true)} className="max-sm:h-11">
              <Plus aria-hidden="true" /> New bot
            </Button>
          )
        }
      />
      <div className="flex flex-col gap-8 pb-10">
        {people.isPending && (
          <div className="flex flex-col gap-2" aria-busy="true">
            <Skeleton className="h-16 rounded-lg" />
            <Skeleton className="h-16 rounded-lg" />
            <Skeleton className="h-16 rounded-lg" />
          </div>
        )}
        {people.isError && (
          <div className="rounded-lg border border-subtle bg-surface">
            <ErrorState title="Could not load people" error={people.error} onRetry={() => void people.refetch()} />
          </div>
        )}
        {people.data && (
          <>
            <Group title="Humans" count={humans.length} empty="No people yet.">
              {humans.map((p) => (
                <PersonRow key={p.id} person={p} mentions={byPerson.get(p.id) ?? 0} isMe={!!p.user_id && p.user_id === s?.user?.id} canManage={canManage} onOpen={() => setPerson(p.id)} />
              ))}
            </Group>
            <Group
              title="Bots"
              count={bots.length}
              empty={
                <EmptyState
                  icon={Users}
                  title="No bots yet."
                  description="Mention a bot like @home-bot in an item and Orbit sends the item to your own service."
                  className="py-10"
                  action={
                    canManage ? (
                      <Button variant="primary" size="lg" onClick={() => setCreating(true)}>
                        <Plus aria-hidden="true" /> New bot
                      </Button>
                    ) : undefined
                  }
                />
              }
            >
              {bots.map((p) => (
                <PersonRow key={p.id} person={p} mentions={byPerson.get(p.id) ?? 0} canManage={canManage} onOpen={() => setPerson(p.id)} />
              ))}
            </Group>
          </>
        )}
      </div>
      <PersonSheet
        target={target}
        onClose={() => {
          setCreating(false)
          setPerson(undefined)
        }}
        onOpenPerson={(id) => setPerson(id, true)}
      />
    </PageContainer>
  )
}

function Group({ title, count, empty, children }: { title: string; count: number; empty: React.ReactNode; children: React.ReactNode }) {
  const id = React.useId()
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-3 flex items-center gap-2 text-section text-primary">
        {title}
        <Badge shape="count">{count}</Badge>
      </h2>
      {count === 0 ? (
        typeof empty === 'string' ? (
          <p className="rounded-lg border border-dashed border-default px-4 py-6 text-center text-[13px] text-muted">{empty}</p>
        ) : (
          <div className="rounded-lg border border-dashed border-default">{empty}</div>
        )
      ) : (
        <ul aria-label={title} className="divide-y divide-subtle overflow-hidden rounded-lg border border-subtle bg-surface">
          {children}
        </ul>
      )}
    </section>
  )
}

function PersonRow({ person, mentions, isMe, canManage, onOpen }: { person: Person; mentions: number; isMe?: boolean; canManage: boolean; onOpen: () => void }) {
  const qc = useQueryClient()
  const w = person.webhook
  const [pending, setPending] = React.useState<boolean>()
  const enabled = pending ?? w?.enabled ?? false
  const toggle = async (on: boolean) => {
    setPending(on)
    try {
      await updatePerson(person, { enabled: on })
      await qc.invalidateQueries({ queryKey: peopleKeys.all })
      announce(on ? `@${person.handle} enabled.` : `@${person.handle} disabled.`, 'success')
    } catch (e) {
      announce(errorMessage(e), 'error')
    } finally {
      setPending(undefined)
    }
  }
  return (
    <li className="flex items-center gap-2 pr-3 hover:bg-surface-hover">
      <button
        type="button"
        onClick={onOpen}
        className="flex min-h-[60px] min-w-0 flex-1 items-center gap-3 rounded-md py-3 pl-4 text-left focus-visible:ring-[3px] focus-visible:ring-accent/25 focus-visible:outline-none pointer-coarse:min-h-16"
      >
        <PersonAvatar name={person.display_name} color={person.color} icon={person.icon} iconStyle={person.icon_style} />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-item text-primary">{person.display_name}</span>
            <Chip tone={person.kind === 'webhook' ? 'mcp' : 'neutral'}>{person.kind === 'webhook' ? 'Bot' : 'Human'}</Chip>
            {isMe && <Chip tone="primary">You</Chip>}
            {w && !w.enabled && <Chip tone="time">Disabled</Chip>}
          </span>
          <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 text-meta font-normal text-muted">
            <code className="font-mono text-secondary">@{person.handle}</code>
            {w && (
              <>
                <span aria-hidden="true">·</span>
                <span className="min-w-0 truncate font-mono">{hostOf(w.url)}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>
              {mentions} {mentions === 1 ? 'mention' : 'mentions'}
            </span>
          </span>
        </span>
        <ChevronRight className={cn('size-4 shrink-0 text-muted', w && 'max-sm:hidden')} strokeWidth={1.75} aria-hidden="true" />
      </button>
      {w && (
        <Switch
          checked={enabled}
          onCheckedChange={(on) => void toggle(on)}
          disabled={!canManage || pending !== undefined}
          aria-label={`@${person.handle} enabled`}
        />
      )}
    </li>
  )
}
