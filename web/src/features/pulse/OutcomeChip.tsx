import { Chip, type ChipTone } from '@/components/ui/chip'
import type { Outcome } from './api'

export const OUTCOMES: { id: Outcome; label: string; tone: ChipTone; hint: string }[] = [
  { id: 'matched', label: 'Matched', tone: 'location', hint: 'The rule created or changed an item' },
  { id: 'skipped', label: 'Skipped', tone: 'neutral', hint: 'when was false, or no item matched the target' },
  { id: 'error', label: 'Error', tone: 'urgent', hint: 'An expression or the item failed; not retried' },
  { id: 'duplicate', label: 'Duplicate', tone: 'time', hint: 'A redelivery of an event already handled' },
]

export const isOutcome = (v: unknown): v is Outcome => OUTCOMES.some((o) => o.id === v)

export function OutcomeChip({ outcome }: { outcome: Outcome }) {
  const o = OUTCOMES.find((x) => x.id === outcome) ?? OUTCOMES[1]!
  return (
    <Chip tone={o.tone} dot title={o.hint}>
      {o.label}
    </Chip>
  )
}
