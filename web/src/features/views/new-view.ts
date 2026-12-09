import { openCreateView } from './editor/editor-store'

/**
 * openNewView starts creating a custom view: the Edit View drawer opens on
 * the starter templates (sidebar "+ New view", the mobile Views screen and
 * the palette all call it). `folderId` files the new view in that folder.
 */
export function openNewView(folderId?: string) {
  openCreateView({ folderId })
}
