import { createFileRoute } from '@tanstack/react-router'
import { validateItemSearch } from '@/features/items/inspector-route'
import { FolderPage, validateFolderSearch } from '@/features/views/FolderPage'

export const Route = createFileRoute('/_app/folders/$id')({
  staticData: { captureBar: true },
  // ?tab=all shows the All items tab; ?item=itm_… opens the inspector.
  validateSearch: (s: Record<string, unknown>) => ({ ...validateItemSearch(s), ...validateFolderSearch(s) }),
  component: Folder,
})

function Folder() {
  const { id } = Route.useParams()
  return <FolderPage key={id} id={id} />
}
