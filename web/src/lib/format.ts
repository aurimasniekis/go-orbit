const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
const dateTimeFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })

/** formatDate renders an unambiguous calendar date such as "15 Nov 2026". Accepts YYYY-MM-DD or ISO timestamps. */
export function formatDate(v: string | undefined | null): string {
  if (!v) return '—'
  const d = /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + 'T12:00:00') : new Date(v)
  return Number.isNaN(d.getTime()) ? v : dateFmt.format(d)
}

export function formatDateTime(v: string | undefined | null): string {
  if (!v) return '—'
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? v : dateTimeFmt.format(d)
}

/** relativeTime renders "3 h ago" style text for freshness indicators. */
export function relativeTime(v: string | undefined | null, now = Date.now()): string {
  if (!v) return 'never'
  const s = Math.round((now - new Date(v).getTime()) / 1000)
  const abs = Math.abs(s)
  const unit = abs < 60 ? [s, 's'] : abs < 3600 ? [Math.round(s / 60), 'min'] : abs < 86400 ? [Math.round(s / 3600), 'h'] : [Math.round(s / 86400), 'd']
  return s >= 0 ? `${unit[0]} ${unit[1]} ago` : `in ${-Number(unit[0])} ${unit[1]}`
}

/** A readable client name from a user agent: "Safari on iPhone", "Chrome on macOS". */
export function clientName(ua?: string): string {
  if (!ua) return 'Unknown client'
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /curl|Go-http|python/i.test(ua) ? 'Script' : 'Browser'
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : ''
  return os ? `${browser} on ${os}` : browser
}
