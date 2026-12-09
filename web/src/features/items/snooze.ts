/** Snooze presets for an item without reminders: move its due date to a sensible next slot (9:00 local). */
export interface SnoozeOption {
  id: 'later' | 'tomorrow' | 'weekend' | 'next-week'
  label: string
  at: Date
}

function at9(d: Date, addDays: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + addDays, 9, 0, 0, 0)
}

export function snoozeOptions(now: Date = new Date()): SnoozeOption[] {
  const out: SnoozeOption[] = []
  const later = new Date(now.getTime() + 3 * 3600_000)
  later.setMinutes(0, 0, 0)
  if (later.getDate() === now.getDate()) out.push({ id: 'later', label: 'Later today', at: later })
  out.push({ id: 'tomorrow', label: 'Tomorrow 9:00', at: at9(now, 1) })
  const dow = now.getDay() // 0 Sun … 6 Sat
  if (dow !== 6 && dow !== 0) out.push({ id: 'weekend', label: 'This weekend', at: at9(now, 6 - dow) })
  out.push({ id: 'next-week', label: 'Next week', at: at9(now, ((8 - dow) % 7) || 7) })
  return out
}
