import { Lock, Plus, X } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { headerErrors, newHeaderRow, rowsFromNames, type HeaderRow, type HeadersMode } from './headers'

/**
 * HeadersEditor edits static request headers. Values are write-only: a saved
 * header shows as "set" and its value is never loaded. Replacing the set means
 * typing every value again, because the API replaces all headers at once.
 */
export function HeadersEditor({
  storedNames,
  mode,
  rows,
  onChange,
  showErrors,
}: {
  /** Names already saved on the bot (empty when creating). */
  storedNames: string[]
  mode: HeadersMode
  rows: HeaderRow[]
  onChange: (mode: HeadersMode, rows: HeaderRow[]) => void
  showErrors: boolean
}) {
  const errors = showErrors ? headerErrors(rows) : {}
  const editing = mode === 'replace'
  const creating = storedNames.length === 0 && !editing

  if (!editing && storedNames.length > 0) {
    return (
      <div className="flex flex-col gap-2">
        <ul aria-label="Saved headers" className="flex flex-col gap-1.5">
          {storedNames.map((n) => (
            <li key={n} className="flex min-h-9 items-center justify-between gap-2 rounded-md border border-subtle bg-canvas px-3 py-1.5">
              <code className="min-w-0 truncate font-mono text-[13px] text-primary">{n}</code>
              <Badge tone="location">
                <Lock aria-hidden="true" /> set
              </Badge>
            </li>
          ))}
        </ul>
        <p className="text-meta font-normal text-muted">Values are never shown again. To change one, replace the headers and enter every value again.</p>
        <Button size="md" className="self-start pointer-coarse:h-11" onClick={() => onChange('replace', rowsFromNames(storedNames))}>
          Replace headers
        </Button>
      </div>
    )
  }

  const set = (id: string, patch: Partial<HeaderRow>) =>
    onChange(
      'replace',
      rows.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    )
  return (
    <div className="flex flex-col gap-2">
      {rows.length === 0 && <p className="text-meta font-normal text-muted">{creating ? 'No static headers.' : 'All headers will be removed when you save.'}</p>}
      <ul aria-label="Headers" className="flex flex-col gap-2">
        {rows.map((r, i) => {
          const e = errors[r.id]
          return (
            <li key={r.id} className="flex flex-col gap-1">
              <div className="flex items-center gap-1.5">
                <Input
                  aria-label={`Header ${i + 1} name`}
                  aria-invalid={e?.name ? true : undefined}
                  placeholder="X-Api-Key"
                  value={r.name}
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  onChange={(ev) => set(r.id, { name: ev.target.value })}
                  className="font-mono text-[13px]"
                />
                <Input
                  aria-label={`Header ${i + 1} value`}
                  aria-invalid={e?.value ? true : undefined}
                  type="password"
                  autoComplete="off"
                  placeholder="Value"
                  value={r.value}
                  onChange={(ev) => set(r.id, { value: ev.target.value })}
                  className="font-mono text-[13px]"
                />
                <IconButton
                  label={`Remove header ${i + 1}`}
                  icon={<X />}
                  onClick={() =>
                    onChange(
                      'replace',
                      rows.filter((x) => x.id !== r.id),
                    )
                  }
                />
              </div>
              {(e?.name || e?.value) && <p className="text-meta font-normal text-urgent-fg">{[e.name, e.value].filter(Boolean).join('. ')}</p>}
            </li>
          )
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="md" className="pointer-coarse:h-11" onClick={() => onChange('replace', [...rows, newHeaderRow()])}>
          <Plus aria-hidden="true" /> Add header
        </Button>
        {!creating && (
          <Button size="md" variant="ghost" className="pointer-coarse:h-11" onClick={() => onChange('keep', [])}>
            Keep saved headers
          </Button>
        )}
      </div>
      <p className="text-meta font-normal text-muted">Values are encrypted and write-only. Orbit never shows them again.</p>
    </div>
  )
}
