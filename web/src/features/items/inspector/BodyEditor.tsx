import * as React from 'react'
import { Segmented } from '@/components/ui/segmented'
import { Skeleton } from '@/components/ui/feedback'
import { cn } from '@/lib/utils'

const MarkdownEditor = React.lazy(() => import('./MarkdownEditor'))
const MarkdownPreview = React.lazy(() => import('./MarkdownPreview'))

/**
 * BodyEditor: the item's Markdown notes. Shows the rendered preview when
 * there is text (click it to edit) and the CodeMirror editor otherwise, with
 * a Write / Preview toggle.
 */
export function BodyEditor({ value, onChange, onDone }: { value: string; onChange: (text: string) => void; onDone?: () => void }) {
  const [mode, setMode] = React.useState<'write' | 'preview'>(() => (value.trim() ? 'preview' : 'write'))
  const [focusOnMount, setFocusOnMount] = React.useState(false)

  return (
    <div className="px-5 pb-4">
      <div className="mb-1.5 flex items-center justify-between">
        <span className="text-micro text-muted">
          Notes
        </span>
        <Segmented
          size="sm"
          label="Notes view"
          value={mode}
          onValueChange={(m) => {
            setFocusOnMount(m === 'write')
            setMode(m)
          }}
          options={[
            { value: 'write', label: 'Write' },
            { value: 'preview', label: 'Preview' },
          ]}
        />
      </div>
      <React.Suspense fallback={<Skeleton className="h-16 w-full" />}>
        {mode === 'write' ? (
          <div className="rounded-md border border-transparent px-0 py-1 transition-colors focus-within:border-default">
            <MarkdownEditor value={value} onChange={onChange} onBlur={onDone} label="Notes" placeholder="Add notes in Markdown…" autoFocus={focusOnMount} />
          </div>
        ) : value.trim() ? (
          // Clicking the text (not a link or checkbox) switches to editing.
          // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
          <div
            onClick={(e) => {
              if ((e.target as HTMLElement).closest('a, input, button')) return
              if (window.getSelection()?.toString()) return
              setFocusOnMount(true)
              setMode('write')
            }}
            className={cn('-mx-2 cursor-text rounded-md px-2 py-1 transition-colors hover:bg-surface-hover')}
          >
            <MarkdownPreview source={value} />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              setFocusOnMount(true)
              setMode('write')
            }}
            className="w-full rounded-md py-1 text-left text-body text-muted transition-colors hover:text-secondary"
          >
            No notes yet. Add some…
          </button>
        )}
      </React.Suspense>
    </div>
  )
}
