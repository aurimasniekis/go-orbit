import { openCreateView } from './editor/editor-store'

/**
 * openNewView starts creating a custom view: the Edit View drawer opens on
 * the starter templates (sidebar "+ New view", the mobile Views screen and
 * the palette all call it).
 */
export function openNewView() {
  openCreateView()
}
