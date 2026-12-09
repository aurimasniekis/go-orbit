import { ToggleGroup as G } from 'radix-ui'
import { cn } from '@/lib/utils'
import { PRESETS, type PresetId } from './presets'

/** PresetPicker: single choice between CalDAV providers; 44 px high on touch. */
export function PresetPicker({ value, onChange }: { value: PresetId; onChange: (id: PresetId) => void }) {
  return (
    <G.Root
      type="single"
      value={value}
      onValueChange={(v) => v && onChange(v as PresetId)}
      aria-label="Provider"
      className="grid grid-cols-2 gap-1.5 sm:grid-cols-4"
    >
      {PRESETS.map((p) => (
        <G.Item
          key={p.id}
          value={p.id}
          className={cn(
            'inline-flex h-9 items-center justify-center rounded-md border border-default bg-canvas px-2 text-[13px] font-medium text-secondary pointer-coarse:h-11',
            'transition-colors duration-150 ease-orbit hover:border-strong hover:text-primary',
            'data-[state=on]:border-accent/60 data-[state=on]:bg-accent-soft data-[state=on]:text-accent-fg',
          )}
        >
          {p.label}
        </G.Item>
      ))}
    </G.Root>
  )
}
