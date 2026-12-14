import { api } from '@/lib/api/client'
import type { Arranged, Folder, FolderDeleted, FolderInput } from '@/lib/api/types'
import { etagFor } from '@/features/items/api'

/** Typed calls for view folders and arrange-views (docs/contracts/core-api.md "View folders"). */

const fid = (id: string) => encodeURIComponent(id)

export function getFolder(id: string, signal?: AbortSignal): Promise<Folder> {
  return api<Folder>(`/view-folders/${fid(id)}`, { signal })
}

export function createFolder(input: FolderInput): Promise<Folder> {
  return api<Folder>('/view-folders', { method: 'POST', body: input })
}

/** putFolder replaces a folder; `revision` is the one the change is based on. */
export function putFolder(id: string, input: FolderInput, revision: number): Promise<Folder> {
  return api<Folder>(`/view-folders/${fid(id)}`, { method: 'PUT', body: input, ifMatch: etagFor(revision) })
}

/** deleteFolder deletes a folder; with `deleteViews` also its subfolders and your views inside. */
export function deleteFolder(id: string, revision: number, deleteViews: boolean): Promise<FolderDeleted> {
  return api<FolderDeleted>(`/view-folders/${fid(id)}`, { method: 'DELETE', ifMatch: etagFor(revision), query: deleteViews ? { delete_views: 'true' } : undefined })
}

export interface Arrangement {
  /** The folder that gets the listed children; "" is the top level. */
  folder_id: string
  folders: string[]
  views: string[]
}

/** arrange makes the listed folders and views the children of one folder, in this order (one transaction). */
export function arrange(a: Arrangement): Promise<Arranged> {
  return api<Arranged>('/views/arrange', { method: 'PUT', body: a })
}

/** toFolderInput is the editable part of a folder, as PUT /view-folders/{id} takes it (position and parent stay). */
export function toFolderInput(f: Folder): FolderInput {
  return { name: f.name, icon: f.icon, icon_style: f.icon_style, description: f.description, shared_with: [...f.shared_with] }
}
