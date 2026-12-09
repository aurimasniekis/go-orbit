import { queryOptions } from '@tanstack/react-query'
import { api, ApiError } from '@/lib/api/client'
import type { components } from '@/lib/api/schema.gen'

/**
 * Notification settings calls (docs/contracts/notifications.md): channel
 * preferences, web push subscriptions, Telegram and the integrations summary.
 */

type S = components['schemas']
export type Preferences = S['Preferences']
export type PushSubscriptionInfo = S['PushSubscription']
export type TelegramStatus = S['TelegramStatus']
export type TelegramLink = S['TelegramLink']
export type TelegramLinkCode = S['TelegramLinkCode']
export type IntegrationsStatus = S['IntegrationsStatus']
export type PushTestResult = S['TestOutBody']

export const notifyKeys = {
  // Same key as features/items/reminder-actions.ts (notificationPrefsKey), so both screens share one copy.
  preferences: ['notifications', 'preferences'] as const,
  pushSubscriptions: ['notifications', 'push-subscriptions'] as const,
  vapid: ['notifications', 'vapid-key'] as const,
  telegramStatus: ['notifications', 'telegram', 'status'] as const,
  telegramLinks: ['notifications', 'telegram', 'links'] as const,
  integrations: ['integrations', 'status'] as const,
}

export const preferencesQuery = queryOptions({
  queryKey: notifyKeys.preferences,
  queryFn: ({ signal }) => api<Preferences>('/notifications/preferences', { signal }),
  staleTime: 60_000,
  retry: false,
})

export type PreferencesInput = { telegram: boolean; web_push: boolean; pulse?: boolean }

export function savePreferences(next: PreferencesInput, revision: number): Promise<Preferences> {
  // If-Match is optional; send it once the preferences exist so two devices do not overwrite each other.
  return api<Preferences>('/notifications/preferences', { method: 'PUT', body: next, ifMatch: revision > 0 ? `"r${revision}"` : undefined })
}

export const pushSubscriptionsQuery = queryOptions({
  queryKey: notifyKeys.pushSubscriptions,
  queryFn: ({ signal }) => api<{ items: PushSubscriptionInfo[] }>('/push/subscriptions', { signal }).then((r) => r.items),
})

/** vapidEnabledQuery tells whether the server runs web push (the key route answers 409 when push.enabled is false). */
export const vapidEnabledQuery = queryOptions({
  queryKey: notifyKeys.vapid,
  queryFn: async ({ signal }) => {
    try {
      await api<{ public_key: string }>('/push/vapid-key', { signal })
      return true
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) return false
      throw e
    }
  },
  staleTime: 5 * 60_000,
  retry: false,
})

export function deletePushSubscription(id: string): Promise<void> {
  return api<void>(`/push/subscriptions/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function sendTestPush(): Promise<PushTestResult> {
  return api<PushTestResult>('/push/test', { method: 'POST' })
}

export const telegramStatusQuery = queryOptions({
  queryKey: notifyKeys.telegramStatus,
  queryFn: ({ signal }) => api<TelegramStatus>('/telegram/status', { signal }),
})

export const telegramLinksQuery = queryOptions({
  queryKey: notifyKeys.telegramLinks,
  queryFn: ({ signal }) => api<{ items: TelegramLink[] }>('/telegram/links', { signal }).then((r) => r.items),
})

export function createTelegramLinkCode(): Promise<TelegramLinkCode> {
  return api<TelegramLinkCode>('/telegram/link-codes', { method: 'POST' })
}

export function deleteTelegramLink(id: string): Promise<void> {
  return api<void>(`/telegram/links/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export const integrationsQuery = queryOptions({
  queryKey: notifyKeys.integrations,
  queryFn: ({ signal }) => api<IntegrationsStatus>('/integrations/status', { signal }),
})

/** telegramDeepLink is the t.me link that starts the bot with the code. */
export function telegramDeepLink(code: TelegramLinkCode, botUsername?: string): string | undefined {
  if (code.deep_link && /^https:\/\/t\.me\//.test(code.deep_link)) return code.deep_link
  if (botUsername && /^[A-Za-z0-9_]{3,64}$/.test(botUsername)) return `https://t.me/${botUsername}?start=${encodeURIComponent(code.code)}`
  return undefined
}

/** countdown formats the time left until `expiresAt` as m:ss (0:00 once expired). */
export function countdown(expiresAt: string, now: number): { text: string; expired: boolean; seconds: number } {
  const s = Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 1000))
  return { text: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, expired: s === 0, seconds: s }
}
