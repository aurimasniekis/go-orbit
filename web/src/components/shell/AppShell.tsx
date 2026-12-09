import * as React from 'react'
import { useMatches, useNavigate } from '@tanstack/react-router'
import { ComposerSheet } from '@/features/composer/ComposerSheet'
import { openComposer } from '@/features/composer/composer-store'
import { SMART_VIEWS } from '@/features/views/smart-views'
import { FolderDialogsHost } from '@/features/views/FolderDialogsHost'
import { ViewEditorHost } from '@/features/views/editor/ViewEditorHost'
import { installKeyboardVars } from '@/lib/keyboard'
import { useLayoutMode } from '@/lib/platform'
import { installShortcuts, openShortcutsHelp, useShortcut } from '@/lib/shortcuts'
import { toggleSidebar, useUI } from '@/lib/ui-store'
import { cn } from '@/lib/utils'
import { CaptureBar } from './CaptureBar'
import { CommandPalette } from './CommandPalette'
import { togglePalette } from './palette'
import { ShortcutsHelp } from './ShortcutsHelp'
import { Sidebar } from './Sidebar'
import { TabBar } from './TabBar'

/**
 * AppShell: sidebar (desktop ≥ 1024 px, icon rail from 768 px) or tab bar and
 * capture bar (phones and the installed PWA), plus the overlays every screen
 * shares: command palette, composer and shortcuts help.
 *
 * Routes opt into the floating capture bar with `staticData: { captureBar: true }`.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const mode = useLayoutMode()
  const collapsedPref = useUI((s) => s.sidebarCollapsed)
  const captureBar = useMatches({ select: (ms) => ms.some((m) => m.staticData?.captureBar) })
  const mobile = mode === 'mobile'
  React.useEffect(installShortcuts, [])
  React.useEffect(installKeyboardVars, [])
  useGlobalShortcuts(mode === 'desktop')

  return (
    <div className="flex min-h-dvh">
      <a href="#main" className="sr-only-focusable fixed top-2 left-2 z-[90] rounded-md bg-accent-solid px-3 py-1.5 text-[13px] font-medium text-on-accent">
        Skip to content
      </a>
      {!mobile && <Sidebar collapsed={mode === 'rail' || collapsedPref} canToggle={mode === 'desktop'} />}
      <main
        id="main"
        tabIndex={-1}
        className={cn('min-w-0 flex-1 outline-none', mobile && 'pt-[env(safe-area-inset-top)]')}
        style={
          mobile
            ? { paddingBottom: `calc(var(--tabbar-height) + env(safe-area-inset-bottom) + ${captureBar ? 'var(--capture-bar-height) + 28px' : '16px'})` }
            : { paddingBottom: 48 }
        }
      >
        {children}
      </main>
      {mobile && captureBar && <CaptureBar />}
      {mobile && <TabBar />}
      <CommandPalette />
      <ComposerSheet />
      <ViewEditorHost />
      <FolderDialogsHost />
      <ShortcutsHelp />
    </div>
  )
}

function useGlobalShortcuts(desktop: boolean) {
  const navigate = useNavigate()
  useShortcut('mod+k', togglePalette, { description: 'Command palette', scope: 'General', allowInOverlay: true })
  useShortcut('c', () => openComposer(), { description: 'New item', scope: 'General' })
  useShortcut('?', openShortcutsHelp, { description: 'Keyboard shortcuts', scope: 'General' })
  useShortcut('[', toggleSidebar, { description: 'Toggle sidebar', scope: 'General' }, desktop)
  useShortcut('/', () => navigate({ to: '/search' }), { description: 'Search', scope: 'Navigation' })
  for (const v of SMART_VIEWS) {
    // SMART_VIEWS is a constant list, so the hook order is stable.
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useShortcut(v.shortcut, () => navigate({ to: v.path }), { description: `Go to ${v.name}`, scope: 'Navigation' })
  }
  useShortcut('g s', () => navigate({ to: '/settings' }), { description: 'Go to Settings', scope: 'Navigation' })
}
