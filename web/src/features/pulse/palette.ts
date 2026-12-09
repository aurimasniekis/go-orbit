import { Radio, Zap } from 'lucide-react'
import type { PaletteEntry, PaletteEnv } from '@/components/shell/palette'
import { can } from '@/lib/session'

const NOTE = 'Needs the automations.manage permission'

/**
 * Palette entries for Pulse (registered in components/shell/palette.ts).
 * "Pulse" itself is a navigation entry from the shared nav. People without
 * automations.manage still find these, marked with the permission they lack;
 * the page then explains it.
 */
export function pulsePaletteEntries({ session }: PaletteEnv): PaletteEntry[] {
  const note = can(session, 'automations.manage') ? undefined : NOTE
  return [
    {
      id: 'action.new-pulse-rule',
      group: 'Actions',
      label: 'New Pulse rule',
      icon: Zap,
      description: note,
      keywords: ['pulse', 'nats', 'automation', 'rule', 'event', 'create'],
      perform: (ctx) => ctx.navigate(note ? '/pulse' : '/pulse?rule=new'),
    },
    {
      id: 'pulse.events',
      group: 'Navigation',
      label: 'Pulse events',
      icon: Radio,
      description: note,
      keywords: ['pulse', 'nats', 'event log', 'stream', 'matched', 'skipped'],
      perform: (ctx) => ctx.navigate(note ? '/pulse' : '/pulse?section=events'),
    },
  ]
}
