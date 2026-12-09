/**
 * CalDAV provider presets (docs/guides/calendar.md). A preset prefills the
 * server URL pattern and says where to create an app password; every field
 * stays editable.
 */

export type PresetId = 'icloud' | 'fastmail' | 'nextcloud' | 'other'

export interface Preset {
  id: PresetId
  label: string
  /** Prefilled server URL ('' for Other). */
  serverUrl: string
  /** Placeholder for the server URL field. */
  urlPlaceholder: string
  /** Hint under the server URL. */
  urlHint: string
  /** Label of the user name field. */
  usernameLabel: string
  /** Where to create an app password. */
  passwordHint: string
}

export const PRESETS: readonly Preset[] = [
  {
    id: 'icloud',
    label: 'iCloud',
    serverUrl: 'https://caldav.icloud.com',
    urlPlaceholder: 'https://caldav.icloud.com',
    urlHint: 'The same address for every iCloud account.',
    usernameLabel: 'Apple Account e-mail',
    passwordHint: 'Use an app-specific password, not your Apple Account password: account.apple.com → Sign-In and Security → App-Specific Passwords.',
  },
  {
    id: 'fastmail',
    label: 'Fastmail',
    serverUrl: 'https://caldav.fastmail.com',
    urlPlaceholder: 'https://caldav.fastmail.com',
    urlHint: 'The same address for every Fastmail account.',
    usernameLabel: 'Full Fastmail address',
    passwordHint: 'Settings → Privacy & Security → Manage app passwords → New app password, with CalDAV access.',
  },
  {
    id: 'nextcloud',
    label: 'Nextcloud',
    serverUrl: 'https://cloud.example.com/remote.php/dav',
    urlPlaceholder: 'https://cloud.example.com/remote.php/dav',
    urlHint: 'Replace cloud.example.com with your server. Keep /remote.php/dav. Use https unless the server is on your local network.',
    usernameLabel: 'Nextcloud user name',
    passwordHint: 'Personal settings → Security → Devices & sessions → Create new app password.',
  },
  {
    id: 'other',
    label: 'Other',
    serverUrl: '',
    urlPlaceholder: 'https://calendar.example.com/dav/',
    urlHint: 'Any CalDAV server, such as Radicale. Use https unless the server is on your local network. Orbit finds your calendars from this address and signs in only there.',
    usernameLabel: 'User name',
    passwordHint: 'Use an app password if your provider offers them. Radicale has none: use the user’s password, or give Orbit its own user.',
  },
]

export const presetById = (id: PresetId): Preset => PRESETS.find((p) => p.id === id) ?? PRESETS[PRESETS.length - 1]!

/**
 * urlAfterPreset gives the server URL to show once `next` is chosen: the
 * preset's own pattern, unless the user typed something of their own (a value
 * that is not empty and is not another preset's pattern), which is kept.
 */
export function urlAfterPreset(current: string, next: PresetId): string {
  const v = current.trim()
  const isPattern = v === '' || PRESETS.some((p) => p.serverUrl === v)
  return isPattern ? presetById(next).serverUrl : current
}

/** presetForUrl recognises an account's provider from its server URL, so its password hint can be shown when editing. */
export function presetForUrl(url: string | undefined): Preset | undefined {
  let host: string
  try {
    host = new URL(url ?? '').hostname
  } catch {
    return undefined
  }
  if (host === 'caldav.icloud.com' || host.endsWith('.icloud.com')) return presetById('icloud')
  if (host.endsWith('fastmail.com')) return presetById('fastmail')
  if (/\/remote\.php\/dav/.test(url ?? '')) return presetById('nextcloud')
  return undefined
}
