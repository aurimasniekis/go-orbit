import * as React from 'react'
import { useViewEditor } from './editor-store'

const ViewEditor = React.lazy(() => import('./ViewEditor'))

/**
 * ViewEditorHost mounts the Edit View drawer (code-split: CodeMirror and the
 * builder load the first time it opens). One host lives in the app shell;
 * `openEditView`, `openCreateView` and `openNewView` open it from anywhere.
 */
export function ViewEditorHost() {
  const open = useViewEditor((s) => s.open)
  const [loaded, setLoaded] = React.useState(open)
  React.useEffect(() => {
    if (open) setLoaded(true)
  }, [open])
  if (!loaded) return null
  return (
    <React.Suspense fallback={null}>
      <ViewEditor />
    </React.Suspense>
  )
}
