import { Store, useSelector } from '@tanstack/react-store'

/** Per-device interface preferences. Saved to localStorage; never sent to the server. */
export interface UIState {
  sidebarCollapsed: boolean
}

export const UI_STORAGE_KEY = 'orbit.ui.v1'
const defaults: UIState = { sidebarCollapsed: false }

function load(): UIState {
  try {
    const raw = localStorage.getItem(UI_STORAGE_KEY)
    if (raw) return { ...defaults, ...(JSON.parse(raw) as Partial<UIState>) }
  } catch {
    // Storage may be unavailable (private mode) or hold bad JSON: use defaults.
  }
  return defaults
}

export const uiStore = new Store<UIState>(load())

uiStore.subscribe(() => {
  try {
    localStorage.setItem(UI_STORAGE_KEY, JSON.stringify(uiStore.state))
  } catch {
    // Quota or private mode: preferences simply do not persist.
  }
})

export function useUI<T>(select: (s: UIState) => T): T {
  return useSelector(uiStore, select)
}

export function toggleSidebar() {
  uiStore.setState((s) => ({ ...s, sidebarCollapsed: !s.sidebarCollapsed }))
}
