import { ChevronRight, Plus } from 'lucide-react'
import type { LabelKey } from '@/lib/api/types'
import { resolveIcon } from '@/lib/icons'
import { BLANK_DRAFT, startFromDraft } from './editor-store'
import { layoutName, Preview } from './LayoutPicker'
import { missingLabelKeys, TEMPLATES } from './templates'

/** TemplatePicker: "New view" starts here, from a starter template or blank. */
export function TemplatePicker({ labelKeys }: { labelKeys: Map<string, LabelKey> }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="mb-1 text-[13px] text-muted">Start from a template and adjust it, or begin with a blank list.</p>
      <ul className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
        {TEMPLATES.map((t) => {
          const Icon = resolveIcon(t.draft.icon)
          const missing = missingLabelKeys(t.labelKeys, labelKeys)
          return (
            <li key={t.id}>
              <button
                type="button"
                data-template={t.id}
                onClick={() => startFromDraft(t.draft, t.labelKeys)}
                className="group/t flex h-full w-full flex-col gap-2 rounded-lg border border-subtle bg-surface p-2.5 text-left transition-colors duration-150 ease-orbit hover:border-default hover:bg-surface-hover"
              >
                <Preview layout={t.draft.layout} className="h-16" />
                <span className="flex items-center gap-2">
                  <Icon className="size-4 shrink-0 text-accent-fg" strokeWidth={1.75} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-item text-primary">{t.name}</span>
                  <span className="font-mono text-micro text-muted">{layoutName(t.draft.layout)}</span>
                </span>
                <span className="line-clamp-2 text-[13px] leading-5 text-muted">{t.description}</span>
                {missing.length > 0 && <span className="text-micro text-faint">Adds labels: {missing.map((k) => k.name).join(', ')}</span>}
              </button>
            </li>
          )
        })}
      </ul>
      <button
        type="button"
        data-template="blank"
        onClick={() => startFromDraft({ ...BLANK_DRAFT, name: '' })}
        className="mt-1 flex min-h-12 items-center gap-3 rounded-lg border border-dashed border-default px-3 text-left text-[13px] text-secondary transition-colors hover:border-strong hover:bg-surface-hover hover:text-primary"
      >
        <Plus className="size-4" strokeWidth={1.75} aria-hidden="true" />
        <span className="flex-1">Blank view</span>
        <ChevronRight className="size-4 text-muted" strokeWidth={1.75} aria-hidden="true" />
      </button>
    </div>
  )
}
