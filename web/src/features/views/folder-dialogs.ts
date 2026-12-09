import { Store, useSelector } from '@tanstack/react-store'
import type { Folder } from '@/lib/api/types'
import type { FolderNode, TreeNode } from './tree'

/**
 * Which folder dialog is open. One host (FolderDialogsHost) lives in the app
 * shell; menus, the folder page and the palette open a dialog with these.
 */
export type FolderDialog =
  | { kind: 'edit'; folder: Folder }
  | { kind: 'new'; parentId: string }
  | { kind: 'move'; node: TreeNode }
  | { kind: 'delete'; node: FolderNode }
  | { kind: 'share'; folder: Folder }
  | null

export const folderDialog = new Store<{ dialog: FolderDialog; seq: number }>({ dialog: null, seq: 0 })

const open = (dialog: FolderDialog) => folderDialog.setState((s) => ({ dialog, seq: s.seq + 1 }))

export const openEditFolder = (folder: Folder) => open({ kind: 'edit', folder })
/** openNewFolder opens the new-folder sheet; `parentId` "" is the top level. */
export const openNewFolder = (parentId = '') => open({ kind: 'new', parentId })
export const openMoveTo = (node: TreeNode) => open({ kind: 'move', node })
export const openDeleteFolder = (node: FolderNode) => open({ kind: 'delete', node })
export const openShareFolder = (folder: Folder) => open({ kind: 'share', folder })
export const closeFolderDialog = () => folderDialog.setState((s) => ({ ...s, dialog: null }))

export function useFolderDialog() {
  return useSelector(folderDialog, (s) => s)
}
