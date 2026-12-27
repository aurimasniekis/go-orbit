import { CalendarClock, CalendarRange, Link2, Repeat } from 'lucide-react'
import { Chip } from '@/components/ui/chip'
import { resolveStyledIcon } from '@/lib/styled-icon'
import type { LabelKey } from './api'
import { labelDisplay, type TokenChip } from './chips'
import { formatWhen, type DatePhrase, type DateRole } from './dates'
import type { LinkPreviewResult } from './link-preview'
import { BASIS_NAMES, describeRule, type RepeatBasis } from '@/features/items/repeat'
import type { RepeatPhrase, RepeatPlan } from './repeat'

export interface TokenChipsProps {
  chips: TokenChip[]
  date?: DatePhrase
  dateRole: DateRole
  now: Date
  labelKeys: LabelKey[] | undefined
  onRemove: (chip: TokenChip) => void
  onDismissDate: (d: DatePhrase) => void
  onToggleDateRole: (d: DatePhrase) => void
  repeat?: { phrase: RepeatPhrase; plan: RepeatPlan }
  onDismissRepeat?: (key: string) => void
  onRepeatBasis?: (key: string, basis: RepeatBasis) => void
  /** The preview of the first link, when the server has one: its chip shows the page title. */
  preview?: LinkPreviewResult
}

/**
 * TokenChips mirrors what the composer understood: the date, label values by
 * their display names (`High`, not `urgency=high`), tags, people and links.
 */
export function TokenChips({ chips, date, dateRole, now, labelKeys, onRemove, onDismissDate, onToggleDateRole, repeat, onDismissRepeat, onRepeatBasis, preview }: TokenChipsProps) {
  if (!chips.length && !date && !repeat) return null
  const order = { label: 0, mention: 1, tag: 2, url: 3 }
  const sorted = [...chips].sort((a, b) => order[a.kind] - order[b.kind])
  return (
    <ul aria-label="Detected details" className="flex flex-wrap items-center gap-1.5">
      {date && <DateChip date={date} role={dateRole} now={now} onDismiss={() => onDismissDate(date)} onToggle={() => onToggleDateRole(date)} />}
      {repeat && (
        <RepeatChip
          {...repeat}
          now={now}
          showFirst={!date}
          onDismiss={() => onDismissRepeat?.(repeat.phrase.key)}
          onBasis={(b) => onRepeatBasis?.(repeat.phrase.key, b)}
        />
      )}
      {sorted.map((c) => (
        <li key={c.id} className="flex">
          {c.kind === 'label' ? (
            <LabelChip chip={c} labelKeys={labelKeys} onRemove={() => onRemove(c)} />
          ) : c.kind === 'tag' ? (
            <Chip tone="neutral" onRemove={() => onRemove(c)} removeLabel={`tag ${c.value}`} className="text-secondary">
              #{c.value}
            </Chip>
          ) : c.kind === 'mention' ? (
            <Chip tone="primary" onRemove={() => onRemove(c)} removeLabel={`mention ${c.value}`}>
              @{c.value}
            </Chip>
          ) : (
            <Chip
              tone="neutral"
              icon={Link2}
              onRemove={() => onRemove(c)}
              removeLabel={`link ${c.host}`}
              title={preview && sameLink(preview, c.value) ? `${preview.title || preview.site_name} · ${c.value}` : c.value}
              className={preview && sameLink(preview, c.value) ? 'max-w-72' : undefined}
              data-link-preview={preview && sameLink(preview, c.value) ? '' : undefined}
            >
              <a href={c.value} target="_blank" rel="noreferrer noopener" className="text-secondary underline-offset-2 hover:text-primary hover:underline">
                {preview && sameLink(preview, c.value) ? (
                  <>
                    <span className="font-medium text-primary">{preview.title || preview.site_name}</span> <span className="text-muted">· {c.host}</span>
                  </>
                ) : (
                  c.host
                )}
              </a>
            </Chip>
          )}
        </li>
      ))}
    </ul>
  )
}

function LabelChip({ chip, labelKeys, onRemove }: { chip: Extract<TokenChip, { kind: 'label' }>; labelKeys: LabelKey[] | undefined; onRemove: () => void }) {
  const d = labelDisplay(chip.key, chip.value, labelKeys)
  const key = labelKeys?.find((k) => k.key === chip.key)
  const icon = key?.icon ? resolveStyledIcon(key.icon, key.icon_style) : undefined
  return (
    <Chip tone={d.tone} dot={!icon && d.known} icon={icon} onRemove={onRemove} removeLabel={`${d.keyName} ${d.text}`} title={`${chip.key}=${chip.value}`}>
      {d.known ? (
        <>
          <span className="sr-only">{d.keyName}: </span>
          {d.text}
        </>
      ) : (
        <>
          <span className="text-muted">{d.keyName}</span> {d.text}
        </>
      )}
    </Chip>
  )
}

function DateChip({ date, role, now, onDismiss, onToggle }: { date: DatePhrase; role: DateRole; now: Date; onDismiss: () => void; onToggle: () => void }) {
  const when = formatWhen(date.at, date.allDay, now, role === 'start' ? date.endAt : undefined)
  const label = role === 'start' ? 'Starts' : 'Due'
  const other = role === 'start' ? 'due' : 'start'
  return (
    <li className="flex">
      <Chip tone="time" onRemove={onDismiss} removeLabel={`date ${when}`} data-date-chip="">
        <button
          type="button"
          onClick={onToggle}
          title={`From “${date.text}”. Click to make it the ${other} time.`}
          className="inline-flex items-center gap-1 rounded-xs"
        >
          {role === 'start' ? <CalendarRange className="size-3" strokeWidth={1.75} aria-hidden="true" /> : <CalendarClock className="size-3" strokeWidth={1.75} aria-hidden="true" />}
          <span className="opacity-75">{label}</span> <span className="tabular">{when}</span>
          <span className="sr-only">, change to {other}</span>
        </button>
      </Chip>
    </li>
  )
}

/** RepeatChip says how the item will repeat; a click changes what the next date counts from, where there is a choice. */
function RepeatChip({ phrase, plan, now, showFirst, onDismiss, onBasis }: { phrase: RepeatPhrase; plan: RepeatPlan; now: Date; showFirst: boolean; onDismiss: () => void; onBasis: (b: RepeatBasis) => void }) {
  const basis = plan.rule.basis ?? 'schedule'
  const next = plan.bases[(plan.bases.indexOf(basis) + 1) % plan.bases.length]!
  const rule = describeRule(plan.rule)
  const body = (
    <>
      <Repeat className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
      <span>Repeats {rule}</span>
      {showFirst && <span className="tabular opacity-75">· first {formatWhen(plan.at, plan.allDay, now)}</span>}
    </>
  )
  return (
    <li className="flex max-w-full">
      <Chip tone="time" onRemove={onDismiss} removeLabel={`repeat ${rule}`} data-repeat-chip="" className="h-auto min-h-[22px] max-w-full whitespace-normal pointer-coarse:min-h-11 [&>span]:whitespace-normal">
        {next === basis ? (
          <span className="inline-flex items-center gap-1" title={`From “${phrase.text}”.`}>
            {body}
          </span>
        ) : (
          <button type="button" onClick={() => onBasis(next)} title={`From “${phrase.text}”. Click to count from ${BASIS_NAMES[next].toLowerCase()}.`} className="inline-flex min-w-0 flex-wrap items-center gap-1 rounded-xs text-left pointer-coarse:min-h-11">
            {body}
            <span className="sr-only">, change to count from {BASIS_NAMES[next].toLowerCase()}</span>
          </button>
        )}
      </Chip>
    </li>
  )
}

/** sameLink matches a preview to the typed URL (the server answers with the normalised URL). */
function sameLink(p: LinkPreviewResult, typed: string): boolean {
  const norm = (u: string) => {
    try {
      const x = new URL(u)
      x.hash = ''
      return x.toString()
    } catch {
      return u
    }
  }
  return norm(p.url) === norm(typed) || p.url === typed
}
