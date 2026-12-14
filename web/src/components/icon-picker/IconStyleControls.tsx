import * as React from 'react'
import { Check, FlipHorizontal2, FlipVertical2, Palette, RotateCcw } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Segmented } from '@/components/ui/segmented'
import {
  compactIconStyle,
  DEFAULT_CUSTOM_COLOR,
  HEX_COLOR_RE,
  ICON_ROTATIONS,
  isDefaultIconStyle,
  MIN_ICON_CONTRAST,
  normalizeIconStyle,
  surfaceContrast,
  type IconColorToken,
  type IconRotation,
  type IconStyle,
} from '@/lib/icon-style'
import { cn } from '@/lib/utils'

/** The palette tokens as swatches: the label and avatar colours, in the same order everywhere. */
const SWATCHES: { id: IconColorToken; label: string; swatch: string }[] = [
  { id: 'neutral', label: 'Grey', swatch: 'bg-secondary' },
  { id: 'primary', label: 'Indigo', swatch: 'bg-accent' },
  { id: 'mcp', label: 'Violet', swatch: 'bg-mcp' },
  { id: 'location', label: 'Green', swatch: 'bg-location' },
  { id: 'time', label: 'Amber', swatch: 'bg-time' },
  { id: 'urgent', label: 'Rose', swatch: 'bg-urgent' },
]

const ring = 'focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent/25'
const swatchBtn = cn('relative flex size-8 items-center justify-center rounded-full disabled:opacity-50 pointer-coarse:size-9', ring)

/**
 * IconStyleControls edits an icon's style: a colour (the Orbit palette or any
 * #rrggbb), a rotation and horizontal and vertical flips. It warns, never
 * blocks, when a custom colour is hard to see on the surface. It is controlled:
 * onChange gets the whole new style (only the non-default fields).
 */
export function IconStyleControls({ value, onChange, disabled, className }: { value: IconStyle | null | undefined; onChange: (s: IconStyle) => void; disabled?: boolean; className?: string }) {
  const s = normalizeIconStyle(value)
  const isCustom = HEX_COLOR_RE.test(s.color)
  // Picking Custom shows the inputs before the colour is valid, so remember the choice.
  const [customOpen, setCustomOpen] = React.useState(isCustom)
  const showCustom = isCustom || customOpen
  const [hex, setHex] = React.useState(isCustom ? s.color : DEFAULT_CUSTOM_COLOR)
  React.useEffect(() => {
    if (HEX_COLOR_RE.test(s.color)) setHex(s.color)
  }, [s.color])
  const hexValid = HEX_COLOR_RE.test(hex)
  const ratio = isCustom ? surfaceContrast(s.color) : null
  const low = ratio !== null && ratio < MIN_ICON_CONTRAST

  const set = (patch: Partial<IconStyle>) => onChange(compactIconStyle({ ...s, ...patch }))
  const setCustom = (c: string) => {
    setHex(c)
    if (HEX_COLOR_RE.test(c)) set({ color: c.toLowerCase() })
  }
  return (
    <div role="group" aria-label="Icon style" className={cn('flex flex-col gap-2', className)}>
      <div className="text-micro text-muted" aria-hidden="true">
        Style
      </div>
      <div role="radiogroup" aria-label="Icon colour" className="flex flex-wrap items-center gap-0.5">
        <button
          type="button"
          role="radio"
          aria-checked={!s.color && !customOpen}
          aria-label="Default colour"
          title="Default colour"
          disabled={disabled}
          onClick={() => {
            setCustomOpen(false)
            set({ color: '' })
          }}
          className={swatchBtn}
        >
          <span className="flex size-5 items-center justify-center rounded-full border border-strong bg-canvas">{!s.color && !customOpen && <Check className="size-3 text-primary" strokeWidth={2.5} aria-hidden="true" />}</span>
        </button>
        {SWATCHES.map((c) => {
          const on = s.color === c.id
          return (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={c.label}
              title={c.label}
              disabled={disabled}
              onClick={() => {
                setCustomOpen(false)
                set({ color: c.id })
              }}
              className={swatchBtn}
            >
              <span className={cn('flex size-5 items-center justify-center rounded-full', c.swatch)}>{on && <Check className="size-3 text-canvas" strokeWidth={2.5} aria-hidden="true" />}</span>
            </button>
          )
        })}
        <button
          type="button"
          role="radio"
          aria-checked={showCustom}
          aria-label="Custom colour"
          title="Custom colour"
          disabled={disabled}
          onClick={() => {
            setCustomOpen(true)
            if (!isCustom) set({ color: hexValid ? hex.toLowerCase() : DEFAULT_CUSTOM_COLOR })
          }}
          className={swatchBtn}
        >
          <span className={cn('flex size-5 items-center justify-center rounded-full border border-dashed border-strong text-secondary', showCustom && 'border-accent text-accent-fg')}>
            <Palette className="size-3" strokeWidth={2} aria-hidden="true" />
          </span>
        </button>
      </div>

      {showCustom && (
        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-label="Custom colour picker"
            value={isCustom ? s.color : DEFAULT_CUSTOM_COLOR}
            disabled={disabled}
            onChange={(e) => setCustom(e.target.value)}
            className={cn('h-8 w-10 shrink-0 cursor-pointer rounded-md border border-default bg-canvas p-0.5 disabled:opacity-50 pointer-coarse:h-11 pointer-coarse:w-12', ring)}
          />
          <Input
            value={hex}
            onChange={(e) => setCustom(e.target.value.trim())}
            aria-label="Custom colour (hex)"
            aria-invalid={!hexValid || undefined}
            placeholder={DEFAULT_CUSTOM_COLOR}
            maxLength={7}
            spellCheck={false}
            autoCapitalize="none"
            disabled={disabled}
            className="w-28 font-mono"
          />
          {!hexValid && <span className="text-[12px] text-muted">Use #rrggbb</span>}
        </div>
      )}
      {low && (
        <p role="status" data-testid="icon-contrast-warning" className="text-[12px] text-time-fg">
          Low contrast ({ratio!.toFixed(1)}:1 against the background). This colour may be hard to see; aim for at least {MIN_ICON_CONTRAST}:1.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Segmented
          label="Rotate icon"
          size="md"
          disabled={disabled}
          value={String(s.rotate)}
          onValueChange={(v) => set({ rotate: Number(v) as IconRotation })}
          options={ICON_ROTATIONS.map((r) => ({ value: String(r), label: `${r}°` }))}
        />
        <div role="group" aria-label="Flip icon" className="flex gap-0.5">
          {[
            { key: 'h_flip' as const, label: 'Flip horizontally', Icon: FlipHorizontal2 },
            { key: 'v_flip' as const, label: 'Flip vertically', Icon: FlipVertical2 },
          ].map(({ key, label, Icon }) => (
            <button
              key={key}
              type="button"
              aria-pressed={s[key]}
              aria-label={label}
              title={label}
              disabled={disabled}
              onClick={() => set({ [key]: !s[key] })}
              className={cn('flex size-7 items-center justify-center rounded-md border border-default text-secondary transition-colors hover:border-strong hover:text-primary disabled:opacity-50 aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:text-accent-fg pointer-coarse:size-9', ring)}
            >
              <Icon className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={disabled || isDefaultIconStyle(s)}
          onClick={() => {
            setCustomOpen(false)
            onChange({})
          }}
          className={cn('flex h-7 items-center gap-1 rounded-md px-2 text-[12px] text-secondary hover:bg-surface-hover hover:text-primary disabled:pointer-events-none disabled:opacity-45 pointer-coarse:h-9', ring)}
        >
          <RotateCcw className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          Reset style
        </button>
      </div>
    </div>
  )
}
