import * as React from 'react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Section is one inspector block: icon + 13/20 title, an optional action, then content; hairline above. */
export function Section({ icon: Icon, title, action, children, className, ...props }: { icon: LucideIcon; title: string; action?: React.ReactNode } & React.ComponentProps<'section'>) {
  const id = React.useId()
  return (
    <section aria-labelledby={id} className={cn('border-t border-subtle px-5 py-4', className)} {...props}>
      <div className="mb-2.5 flex min-h-7 items-center gap-2">
        <Icon className="size-4 shrink-0 text-muted" strokeWidth={1.75} aria-hidden="true" />
        <h3 id={id} className="flex-1 text-section text-primary">
          {title}
        </h3>
        {action}
      </div>
      {children}
    </section>
  )
}

/** DetailRow is a label/editor pair in Details: icon, 96 px name, editor. */
export function DetailRow({ icon: Icon, label, htmlFor, children, className, labelId }: { icon: LucideIcon; label: React.ReactNode; htmlFor?: string; labelId?: string; children: React.ReactNode; className?: string }) {
  const L = htmlFor ? 'label' : 'span'
  return (
    <div className={cn('flex min-h-9 items-center gap-3 pointer-coarse:min-h-11', className)}>
      <Icon className="size-4 shrink-0 text-muted" strokeWidth={1.75} aria-hidden="true" />
      <L htmlFor={htmlFor} id={labelId} className="w-24 shrink-0 truncate text-[13px] text-secondary">
        {label}
      </L>
      <div className="flex min-w-0 flex-1 items-center gap-1">{children}</div>
    </div>
  )
}

/** ghostField: an editor that reads as plain text until hovered or focused (inspector rows). */
export const ghostField =
  'h-8 w-full min-w-0 rounded-md border border-transparent bg-transparent px-2 text-[13px] text-primary transition-colors hover:border-default hover:bg-canvas focus-visible:border-accent focus-visible:bg-canvas focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-accent/25 pointer-coarse:h-11 placeholder:text-muted'

/** ComingSoonRow is the single placeholder row of a section whose feature has not shipped. */
export function ComingSoonRow({ children }: { children: React.ReactNode }) {
  return <p className="rounded-md border border-dashed border-default px-3 py-2.5 text-[13px] leading-5 text-muted">{children}</p>
}
