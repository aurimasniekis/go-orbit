import { CLOCK } from './server'

/**
 * Times for seeds and assertions, relative to "now" in the demo server's
 * timezone. With E2E_CLOCK unset the server and the browser run on the real
 * clock; with it set both are frozen at that instant. Either way the specs
 * compute dates from here instead of assuming a calendar day.
 */

export const TZ = 'Europe/Vilnius'

export function now(): Date {
  return CLOCK ? new Date(CLOCK) : new Date()
}

const partsFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

function wall(instant: number) {
  const p = Object.fromEntries(partsFmt.formatToParts(new Date(instant)).map((x) => [x.type, x.value]))
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day), h: Number(p.hour), min: Number(p.minute), s: Number(p.second) }
}

/** offset is the timezone's UTC offset (ms) at an instant. */
function offset(instant: number): number {
  const w = wall(instant)
  return Date.UTC(w.y, w.m - 1, w.d, w.h, w.min, w.s) - Math.floor(instant / 1000) * 1000
}

/** at is wall-clock h:m in the server's timezone, `days` after today there. */
export function at(days: number, h: number, m = 0): Date {
  const t = wall(now().getTime())
  const guess = Date.UTC(t.y, t.m - 1, t.d + days, h, m)
  let inst = guess - offset(guess)
  inst = guess - offset(inst)
  return new Date(inst)
}

/** iso is the instant as the API writes it (RFC 3339, seconds, Z). */
export function iso(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z')
}

/** hour is the local hour now, for picking times that are still ahead today. */
export function localHour(): number {
  return wall(now().getTime()).h
}

/** dayHeading is a day as the timeline and day headers write it: "Wed 18 Nov". */
export function dayHeading(d: Date): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short' }).format(d)
}

/** weekdayShort is "Tue" for the day of `d`. */
export function weekdayShort(d: Date): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short' }).format(d)
}

/** localInput is the value of a datetime-local input for `d`: 2026-11-17T08:30. */
export function localInput(d: Date): string {
  const w = wall(d.getTime())
  const p = (n: number) => String(n).padStart(2, '0')
  return `${w.y}-${p(w.m)}-${p(w.d)}T${p(w.h)}:${p(w.min)}`
}
