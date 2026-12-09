import { NativeSelect } from '@/components/ui/input'
import { useViewTree } from '../useViewTree'
import { setEditorFolder, useViewEditor } from './editor-store'
import { Row, Section } from './sections'

const EM = String.fromCharCode(0x2003)

/** FolderSection: which of your folders the view is filed in (shown when you have folders, or the view is already in one). */
export function FolderSection() {
  const tree = useViewTree()
  const { folderId, base, mode } = useViewEditor((s) => s)
  const own = mode === 'create' || (!!base && !!tree.me && base.owner_id === tree.me)
  const options = tree.flat.filter((f) => f.mine)
  if (!own || (options.length === 0 && !folderId)) return null
  return (
    <Section title="Folder" className="mt-5">
      <Row label="Filed in" htmlFor="view-folder">
        <NativeSelect id="view-folder" value={folderId} onChange={(e) => setEditorFolder(e.target.value)} className="w-52">
          <option value="">Top level</option>
          {options.map((f) => (
            <option key={f.id} value={f.id}>
              {EM.repeat(f.depth - 1)}
              {f.folder.name}
            </option>
          ))}
        </NativeSelect>
      </Row>
    </Section>
  )
}
