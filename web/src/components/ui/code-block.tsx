import { Check, Copy } from 'lucide-react'
import * as React from 'react'
import { Button } from './button'
import { announce } from '@/lib/announce'
import { cn } from '@/lib/utils'

/** copyText writes to the clipboard and tells the user, politely, when that is not allowed. */
export async function copyText(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text)
    announce(done, 'success')
    return true
  } catch {
    announce('Copy was blocked by the browser. Select the text and copy it by hand.', 'error')
    return false
  }
}

/** CopyButton copies `text`; its label flips to "Copied" for a moment. */
export function CopyButton({ text, label = 'Copy', done = 'Copied', className }: { text: string; label?: string; done?: string; className?: string }) {
  const [copied, setCopied] = React.useState(false)
  React.useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 1600)
    return () => clearTimeout(t)
  }, [copied])
  return (
    <Button
      size="md"
      className={cn('pointer-coarse:h-11 pointer-coarse:px-4', className)}
      onClick={async () => setCopied(await copyText(text, done))}
      aria-label={label}
    >
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      <span aria-hidden="true">{copied ? 'Copied' : label}</span>
    </Button>
  )
}

/** CodeBlock is a captioned, copyable code sample. Long lines scroll inside the block, never the page. */
export function CodeBlock({ caption, code, copyLabel }: { caption: string; code: string; copyLabel: string }) {
  return (
    <figure className="overflow-hidden rounded-md border border-default bg-canvas">
      <figcaption className="flex items-center justify-between gap-3 border-b border-subtle bg-surface px-3 py-1.5">
        <span className="text-meta text-muted">{caption}</span>
        <CopyButton text={code} label={copyLabel} done="Snippet copied" />
      </figcaption>
      {/* tabIndex: a scrollable region must be reachable by keyboard. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex */}
      <pre tabIndex={0} className="overflow-x-auto p-3 font-mono text-[13px] leading-5 text-primary outline-none focus-visible:ring-[3px] focus-visible:ring-accent/25">
        <code>{code}</code>
      </pre>
    </figure>
  )
}
