import { deliveryState, STATE_META } from './status'
import type { Delivery } from './api'
import { Chip } from '@/components/ui/chip'

/** DeliveryStatusChip shows a delivery's state with a coloured dot and its label (never colour alone). */
export function DeliveryStatusChip({ delivery }: { delivery: Pick<Delivery, 'status' | 'attempts'> }) {
  const m = STATE_META[deliveryState(delivery)]
  return (
    <Chip tone={m.tone} dot>
      {m.label}
    </Chip>
  )
}
