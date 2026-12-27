import * as React from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { LoaderCircle, StickyNote } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Input } from '@/components/ui/input'
import { Segmented } from '@/components/ui/segmented'
import { invalidateAfterWrite } from '@/features/items/mutations'
import { announce } from '@/lib/announce'
import { qk } from '@/lib/api/queries'
import { useSession } from '@/lib/session'
import type { NewItemOptions } from '../options'
import { convertSummary, countItems, listTasks, turnIntoNotes } from './convert'
import { Row, Section } from './sections'

const KINDS: { value: NewItemOptions['kind']; label: string }[] = [
  { value: 'task', label: 'Tasks' },
  { value: 'note', label: 'Notes' },
]

interface NewItemsSectionProps {
  value: NewItemOptions
  onChange: (next: NewItemOptions) => void
  /** The view's filter, once valid. Unset for a view that is not saved yet: there is nothing "here" to convert. */
  filter?: string
}

/** NewItemsSection: what the composer starts with in this view, and turning what is already here into notes. */
export function NewItemsSection({ value, onChange, filter }: NewItemsSectionProps) {
  const id = React.useId()
  return (
    <Section title="New items" className="mt-5">
      <Row label="New items here are">
        <Segmented label="New items here are" value={value.kind} onValueChange={(kind) => onChange({ ...value, kind })} options={KINDS} className="pointer-coarse:[&_button]:h-11" />
      </Row>
      <Row label="Starting text" htmlFor={id}>
        <Input id={id} className="w-44" value={value.text} maxLength={200} placeholder="#links" autoCapitalize="none" onChange={(e) => onChange({ ...value, text: e.target.value })} />
      </Row>
      <p className="mt-1 text-meta text-muted">The composer starts with this text, so that new items match the filter.</p>
      {filter !== undefined && <Convert filter={filter} />}
    </Section>
  )
}

function Convert({ filter }: { filter: string }) {
  const qc = useQueryClient()
  const tasks = useQuery({ queryKey: [...qk.items, 'tasks-in-view', filter], queryFn: ({ signal }) => listTasks(filter, signal) })
  const [confirm, setConfirm] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [result, setResult] = React.useState<{ text: string; failed: boolean } | null>(null)
  const n = tasks.data?.length ?? 0
  const me = useSession().data?.user?.id
  // Household items and items that mention you are editable, so they are converted too.
  const others = me ? (tasks.data ?? []).filter((i) => i.owner_id !== me).length : 0

  const run = async () => {
    setConfirm(false)
    setBusy(true)
    const r = await turnIntoNotes(tasks.data ?? [], filter)
    const text = convertSummary(r)
    const failed = r.failed.length > 0 || !!r.stopped
    setResult({ text, failed })
    announce(text, failed ? 'error' : 'success')
    invalidateAfterWrite(qc)
    await qc.invalidateQueries({ queryKey: qk.items })
    setBusy(false)
  }

  return (
    <div className="mt-3">
      {n > 0 ? (
        <Button variant="secondary" className="h-auto min-h-9 py-1.5 text-left whitespace-normal pointer-coarse:min-h-11" disabled={busy} onClick={() => setConfirm(true)}>
          {busy ? <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <StickyNote aria-hidden="true" strokeWidth={1.75} />}
          Turn the {countItems(n)} here into notes
        </Button>
      ) : (
        <p className="text-meta text-muted">
          {tasks.isError ? 'Could not count the items here.' : tasks.isPending ? 'Counting the items here…' : 'There are no tasks here to turn into notes.'}
        </p>
      )}
      {result && <p className={result.failed ? 'mt-2 text-meta break-words text-urgent-fg' : 'mt-2 text-meta text-secondary'}>{result.text}</p>}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Turn ${countItems(n)} into notes?`}
        description={
          <>
            This happens now, without saving the view. Notes have no checkmark; done and in-progress items become open notes. You can turn any of them back into a task.
            {others > 0 && <span className="mt-2 block">Includes {countItems(others)} owned by others.</span>}
          </>
        }
        confirmLabel="Turn into notes"
        onConfirm={run}
      />
    </div>
  )
}
