import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import { Chip } from '@/components/ui/chip'
import { cn } from '@/lib/utils'
import { Combobox } from '../../components/Combobox'
import { normaliseTag, TAG_RE } from '../../labels'
import { tagsQuery } from '../../queries'
import { ghostField } from '../Section'

/**
 * TagsField edits an item's #tags: chips with remove buttons and a field
 * that suggests existing tags (GET /tags?prefix=). Enter, comma or space
 * adds; Backspace in the empty field removes the last tag.
 */
export function TagsField({ tags, onChange, id }: { tags: string[]; onChange: (tags: string[]) => void; id?: string }) {
  const [text, setText] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)
  const [focused, setFocused] = React.useState(false)
  const prefix = normaliseTag(text)
  const q = useQuery({ ...tagsQuery(prefix), enabled: focused })
  const options = (q.data ?? [])
    .filter((t) => !tags.includes(t.tag))
    .slice(0, 8)
    .map((t) => ({ value: t.tag, label: `#${t.tag}`, hint: t.count }))

  const add = (raw: string) => {
    const t = normaliseTag(raw)
    if (!t) return
    if (!TAG_RE.test(t)) {
      setError('Tags use lower-case letters, digits, _ and -.')
      return
    }
    setError(null)
    setText('')
    if (!tags.includes(t)) onChange([...tags, t])
  }

  return (
    <div className="min-w-0 flex-1">
      <div className="flex flex-wrap items-center gap-1.5 py-1">
        {tags.map((t) => (
          <Chip key={t} tone="neutral" onRemove={() => onChange(tags.filter((x) => x !== t))} removeLabel={`tag ${t}`}>
            {`#${t}`}
          </Chip>
        ))}
        <Combobox
          id={id}
          label="Add tag"
          value={text}
          onValueChange={(v) => {
            setError(null)
            if (/[\s,]$/.test(v) && v.trim()) add(v)
            else setText(v)
          }}
          options={options}
          onPick={add}
          onCommit={add}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false)
            if (text.trim()) add(text)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && text === '' && tags.length) onChange(tags.slice(0, -1))
          }}
          placeholder={tags.length ? 'Add tag' : 'Add tags'}
          aria-invalid={error ? true : undefined}
          className="min-w-24 flex-1"
          inputClassName={cn(ghostField, 'h-7 px-1.5 pointer-coarse:h-10')}
        />
      </div>
      {error && <p className="px-1.5 text-meta font-normal text-urgent-fg">{error}</p>}
    </div>
  )
}
