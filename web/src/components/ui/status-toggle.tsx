import * as React from 'react'
import { cn } from '@/lib/utils'

export type ToggleStatus = 'open' | 'in_progress' | 'done'

/** nextStatus is what a click does: anything not done becomes done; done reopens. */
export function nextStatus(s: ToggleStatus): ToggleStatus {
  return s === 'done' ? 'open' : 'done'
}

interface StatusToggleProps extends Omit<React.ComponentProps<'button'>, 'onToggle' | 'children' | 'aria-label'> {
  status: ToggleStatus
  /** Accessible name, usually the item title: "Fix leaky faucet". */
  label: string
  onToggle?: (next: ToggleStatus) => void
}

/**
 * StatusToggle is the round item check (20 px; 44 px hit area on touch).
 * Open is an empty ring, in progress a half-filled ring, done a filled disc
 * whose check draws in. Exposed as a tri-state checkbox (in progress = mixed).
 */
export function StatusToggle({ status, label, onToggle, className, onClick, disabled, ...props }: StatusToggleProps) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={status === 'done' ? true : status === 'in_progress' ? 'mixed' : false}
      aria-label={label}
      data-status={status}
      disabled={disabled}
      onClick={(e) => {
        onClick?.(e)
        if (!e.defaultPrevented) onToggle?.(nextStatus(status))
      }}
      className={cn(
        'group/status relative inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted outline-offset-2',
        'disabled:cursor-default disabled:opacity-50',
        'before:absolute before:-inset-1.5 before:rounded-full before:content-[""] pointer-coarse:before:-inset-3',
        className,
      )}
      {...props}
    >
      <svg viewBox="0 0 20 20" className="size-5 overflow-visible" aria-hidden="true">
        {/* Ring */}
        <circle
          cx="10"
          cy="10"
          r="8.75"
          fill="none"
          strokeWidth="1.5"
          className={cn(
            'stroke-faint transition-[stroke] duration-150 ease-orbit',
            'group-hover/status:stroke-accent-fg group-data-[status=in_progress]/status:stroke-accent group-data-[status=done]/status:stroke-accent',
          )}
        />
        {/* In progress: right half */}
        <path
          d="M10 4.25 A5.75 5.75 0 0 1 10 15.75 Z"
          className="origin-center scale-50 fill-accent opacity-0 transition-[opacity,scale] duration-150 ease-orbit group-data-[status=in_progress]/status:scale-100 group-data-[status=in_progress]/status:opacity-100"
        />
        {/* Done: filled disc */}
        <circle
          cx="10"
          cy="10"
          r="9.5"
          className="origin-center scale-[0.4] fill-accent opacity-0 transition-[opacity,scale] duration-200 ease-orbit group-data-[status=done]/status:scale-100 group-data-[status=done]/status:opacity-100"
        />
        {/* Done: check draws in */}
        <path
          d="M6.4 10.4 L8.8 12.8 L13.8 7.6"
          fill="none"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray="12"
          className={cn(
            'stroke-on-accent [stroke-dashoffset:12] transition-[stroke-dashoffset] duration-200 ease-orbit',
            'group-data-[status=done]/status:[stroke-dashoffset:0] group-data-[status=done]/status:delay-75',
          )}
        />
      </svg>
    </button>
  )
}
