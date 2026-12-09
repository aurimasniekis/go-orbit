import * as React from 'react'
import { Popover as P } from 'radix-ui'
import { inputClass } from '@/components/ui/input'
import { cn } from '@/lib/utils'

export interface ComboOption {
  value: string
  label?: React.ReactNode
  /** Right-aligned hint, e.g. a usage count. */
  hint?: React.ReactNode
}

interface ComboboxProps extends Omit<React.ComponentProps<'input'>, 'value' | 'onChange' | 'onSubmit'> {
  value: string
  onValueChange: (text: string) => void
  options: ComboOption[]
  /** A suggestion was chosen (click or Enter on a highlighted option). */
  onPick: (value: string) => void
  /** Enter without a highlighted suggestion. */
  onCommit?: (text: string) => void
  /** Accessible name of the field. */
  label: string
  inputClassName?: string
  /** Show the suggestions even when the field is empty. */
  openOnFocus?: boolean
}

/**
 * Combobox is a text field with a suggestion list (WAI-ARIA combobox with
 * listbox popup): arrows move, Enter picks, Escape closes the list only.
 */
export function Combobox({ value, onValueChange, options, onPick, onCommit, label, className, inputClassName, openOnFocus, onKeyDown, onFocus, onBlur, ...props }: ComboboxProps) {
  const [open, setOpen] = React.useState(false)
  const [active, setActive] = React.useState(-1)
  const listId = React.useId()
  const inputRef = React.useRef<HTMLInputElement>(null)
  const show = open && options.length > 0 && (openOnFocus || value.length > 0)

  React.useEffect(() => setActive(-1), [options])

  const pick = (v: string) => {
    onPick(v)
    setActive(-1)
  }

  return (
    <P.Root open={show} onOpenChange={(o) => !o && setOpen(false)}>
      <P.Anchor asChild>
        <div className={cn('relative', className)}>
          <input
            ref={inputRef}
            role="combobox"
            aria-label={label}
            aria-autocomplete="list"
            aria-haspopup="listbox"
            aria-expanded={show}
            aria-controls={show ? listId : undefined}
            aria-activedescendant={show && active >= 0 ? `${listId}-${active}` : undefined}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={value}
            onChange={(e) => {
              onValueChange(e.target.value)
              setOpen(true)
            }}
            onFocus={(e) => {
              setOpen(true)
              onFocus?.(e)
            }}
            onBlur={(e) => {
              setOpen(false)
              onBlur?.(e)
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' && options.length) {
                e.preventDefault()
                setOpen(true)
                setActive((a) => (a + 1) % options.length)
                return
              }
              if (e.key === 'ArrowUp' && options.length) {
                e.preventDefault()
                setActive((a) => (a <= 0 ? options.length - 1 : a - 1))
                return
              }
              if (e.key === 'Enter') {
                if (show && active >= 0 && options[active]) {
                  e.preventDefault()
                  pick(options[active]!.value)
                  return
                }
                if (onCommit) {
                  e.preventDefault()
                  onCommit(value)
                  return
                }
              }
              if (e.key === 'Escape' && show) {
                e.preventDefault()
                e.stopPropagation()
                setOpen(false)
                return
              }
              onKeyDown?.(e)
            }}
            className={cn(inputClass, 'h-8 pointer-coarse:h-11', inputClassName)}
            {...props}
          />
        </div>
      </P.Anchor>
      <P.Portal>
        <P.Content
          align="start"
          sideOffset={4}
          collisionPadding={8}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onInteractOutside={(e) => {
            if (inputRef.current?.contains(e.target as Node)) e.preventDefault()
          }}
          className="z-[80] max-h-64 w-[var(--radix-popover-trigger-width)] min-w-48 overflow-y-auto rounded-lg bg-elevated p-1 shadow-float outline-none data-[state=open]:animate-pop-in"
        >
          <div role="listbox" id={listId} aria-label={`${label} suggestions`}>
            {options.map((o, i) => (
              // Keyboard choice happens in the field (aria-activedescendant); options take the pointer.
              // eslint-disable-next-line jsx-a11y/click-events-have-key-events
              <div
                key={o.value}
                id={`${listId}-${i}`}
                tabIndex={-1}
                role="option"
                aria-selected={i === active}
                // Keep focus in the field while choosing with the pointer.
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => pick(o.value)}
                onPointerMove={() => setActive(i)}
                className={cn(
                  'flex h-8 cursor-default items-center gap-2 rounded-sm px-2.5 text-[13px] text-secondary select-none pointer-coarse:h-11',
                  i === active && 'bg-elevated-hover text-primary',
                )}
              >
                <span className="min-w-0 flex-1 truncate">{o.label ?? o.value}</span>
                {o.hint !== undefined && <span className="shrink-0 font-mono text-micro text-muted">{o.hint}</span>}
              </div>
            ))}
          </div>
        </P.Content>
      </P.Portal>
    </P.Root>
  )
}
