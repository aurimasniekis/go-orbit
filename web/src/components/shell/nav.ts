import type { LucideIcon } from 'lucide-react'
import { AppWindow, Bell, Box, CalendarDays, KeyRound, Plug, Settings, ShieldCheck, Tags, Trash2, UserRound, Users, Webhook, Zap } from 'lucide-react'
import type { Permission, SessionInfo } from '@/lib/session'
import { can } from '@/lib/session'

export interface NavItem {
  id: string
  to: string
  label: string
  icon: LucideIcon
  /** Hidden unless the session holds this permission. */
  perm?: Permission
  /** Extra words the command palette matches. */
  keywords?: string[]
  /** Shortcut shown in tooltips and the palette (registered in the shell). */
  shortcut?: string
  description?: string
  /** Palette label when it should say more than the nav label. */
  paletteLabel?: string
}

export interface NavSection {
  id: 'automations' | 'system' | 'account'
  label: string
  items: NavItem[]
}

/**
 * The one navigation definition shared by the desktop sidebar, the mobile
 * "More" screen, the settings sub-navigation and the command palette. Smart
 * and custom views come from features/views (they carry counts).
 */
export const automationsNav: NavSection = {
  id: 'automations',
  label: 'Automations',
  items: [
    { id: 'pulse', to: '/pulse', label: 'Pulse', icon: Zap, perm: 'automations.manage', keywords: ['nats', 'events', 'rules'], description: 'Publish and react to NATS events' },
    { id: 'webhooks', to: '/webhooks', label: 'Webhooks', icon: Webhook, perm: 'automations.manage', keywords: ['http', 'deliveries'], description: 'Signed deliveries to your services' },
  ],
}

export const systemNav: NavSection = {
  id: 'system',
  label: 'System',
  items: [
    { id: 'mcp', to: '/mcp', label: 'MCP', icon: Box, keywords: ['assistant', 'claude', 'agent', 'model context protocol'], description: 'Connect your AI assistant' },
    { id: 'people', to: '/people', label: 'People & bots', icon: Users, keywords: ['mentions', 'personas', 'household'], description: 'Who and what you can mention' },
    { id: 'trash', to: '/trash', label: 'Trash', icon: Trash2, perm: 'items.read', keywords: ['deleted', 'restore', 'bin', 'recycle'], description: 'Restore deleted items' },
    { id: 'settings', to: '/settings', label: 'Settings', icon: Settings, keywords: ['preferences'], shortcut: 'g s', description: 'Account, security and access' },
  ],
}

/** Settings pages: the desktop sub-navigation and the mobile settings list. */
export const settingsNav: NavSection = {
  id: 'account',
  label: 'Settings',
  items: [
    { id: 'profile', to: '/settings/profile', label: 'Profile', icon: UserRound, keywords: ['account', 'name', 'install'], description: 'Your account and this device' },
    { id: 'security', to: '/settings/security', label: 'Security', icon: ShieldCheck, keywords: ['password', 'two-factor', '2fa', 'totp', 'sessions', 'sso', 'oidc'], description: 'Password, two-factor and sessions' },
    { id: 'notifications', to: '/settings/notifications', label: 'Notifications', icon: Bell, perm: 'settings.read', keywords: ['push', 'telegram', 'reminders', 'alerts', 'badge', 'integrations'], description: 'Push, Telegram and integrations' },
    { id: 'calendar', to: '/settings/calendar', label: 'Calendar', paletteLabel: 'Calendar settings', icon: CalendarDays, perm: 'settings.read', keywords: ['caldav', 'google', 'icloud', 'fastmail', 'nextcloud', 'events', 'sync'], description: 'Put items on your calendar' },
    { id: 'labels', to: '/settings/labels', label: 'Labels & fields', icon: Tags, perm: 'items.read', keywords: ['labels', 'fields', 'custom fields', 'keys', 'values', 'enum', 'choices', 'colours'], description: 'Custom fields on items' },
    { id: 'tokens', to: '/settings/tokens', label: 'API tokens', icon: KeyRound, perm: 'tokens.manage', keywords: ['terraform', 'mcp', 'bearer'], description: 'Access for scripts and assistants' },
    { id: 'apps', to: '/settings/apps', label: 'Connected apps', icon: Plug, perm: 'tokens.manage', keywords: ['oauth', 'chatgpt', 'connectors', 'authorize', 'revoke', 'assistants'], description: 'Apps you signed in to Orbit' },
    { id: 'oauth-clients', to: '/settings/oauth-clients', label: 'OAuth clients', icon: AppWindow, perm: 'users.manage', keywords: ['oauth', 'chatgpt', 'client id', 'secret', 'registration'], description: 'Which apps may ask to connect' },
    { id: 'users', to: '/settings/users', label: 'Users', icon: Users, perm: 'users.manage', keywords: ['members', 'household', 'admin'], description: 'Who can sign in' },
  ],
}

export function visible(items: NavItem[], session: SessionInfo | undefined): NavItem[] {
  return items.filter((i) => !i.perm || can(session, i.perm))
}
