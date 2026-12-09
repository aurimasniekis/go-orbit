import { Link, useRouterState } from '@tanstack/react-router'
import type { LucideIcon } from 'lucide-react'
import { Ellipsis, Inbox, Layers, Search, Sun } from 'lucide-react'
import { useViews } from '@/features/views/useViews'
import { useOfflineQueue } from '@/lib/offline'
import { cn } from '@/lib/utils'

interface Tab {
  id: string
  to: string
  label: string
  icon: LucideIcon
  match: (path: string) => boolean
}

const MORE_PATHS = ['/more', '/settings', '/pulse', '/webhooks', '/mcp', '/people']

const tabs: Tab[] = [
  { id: 'today', to: '/today', label: 'Today', icon: Sun, match: (p) => p === '/today' },
  { id: 'inbox', to: '/inbox', label: 'Inbox', icon: Inbox, match: (p) => p === '/inbox' },
  { id: 'views', to: '/views', label: 'Views', icon: Layers, match: (p) => p === '/views' || p.startsWith('/views/') || p.startsWith('/folders/') || p === '/upcoming' || p === '/anytime' },
  { id: 'search', to: '/search', label: 'Search', icon: Search, match: (p) => p === '/search' },
  { id: 'more', to: '/more', label: 'More', icon: Ellipsis, match: (p) => MORE_PATHS.some((m) => p === m || p.startsWith(m + '/')) },
]

/** TabBar: the phone navigation (Today · Inbox · Views · Search · More), above the home indicator. */
export function TabBar() {
  const path = useRouterState({ select: (s) => s.location.pathname })
  const inbox = useViews().smart.find((v) => v.slug === 'inbox')?.count ?? 0
  const waiting = useOfflineQueue().pending
  return (
    <nav aria-label="Primary" className="fixed inset-x-0 bottom-0 z-40 border-t border-subtle bg-sidebar/85 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl backdrop-saturate-150">
      <ul className="mx-auto flex h-[var(--tabbar-height)] max-w-lg items-stretch">
        {tabs.map((t) => {
          const active = t.match(path)
          const badge = t.id === 'inbox' && inbox > 0 ? inbox : 0
          return (
            <li key={t.id} className="flex-1">
              <Link
                to={t.to}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex h-full flex-col items-center justify-center gap-1 text-[10.5px] leading-3 font-medium transition-colors duration-150 ease-orbit',
                  active ? 'text-accent-fg' : 'text-muted active:text-secondary',
                )}
              >
                {active && <span aria-hidden="true" className="absolute top-0 h-0.5 w-7 rounded-b-full bg-accent" />}
                {/* The name comes from the content ("Inbox, 3 new"), so it always matches what is shown. */}
                <span className="order-last">{t.label}</span>
                <span className="relative">
                  <t.icon className="size-[18px]" strokeWidth={active ? 2 : 1.75} aria-hidden="true" />
                  {badge > 0 && (
                    <span
                      className="absolute -top-1.5 left-3 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent-solid px-1 font-mono text-[9.5px] leading-none font-semibold text-on-accent ring-2 ring-sidebar tabular"
                    >
                      <span className="sr-only">, </span>
                      {badge > 99 ? '99+' : badge}
                      <span className="sr-only"> new</span>
                    </span>
                  )}
                  {t.id === 'more' && waiting > 0 && (
                    <span className="absolute -top-0.5 -right-1 size-2 rounded-full bg-time ring-2 ring-sidebar">
                      <span className="sr-only">, changes waiting to sync</span>
                    </span>
                  )}
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
