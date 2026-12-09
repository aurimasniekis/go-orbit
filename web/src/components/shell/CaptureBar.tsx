import * as React from 'react'
import { Mic, Paperclip } from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
import { openComposer } from '@/features/composer/composer-store'
import { addFiles } from '@/features/composer/state'

/**
 * CaptureBar floats above the tab bar on list screens; every part opens the
 * composer. Attach and mic also open the system picker straight away (iOS
 * only allows that inside the tap itself); picked files upload into the
 * composer's draft.
 */
export function CaptureBar() {
  const fileInput = React.useRef<HTMLInputElement>(null)
  const audioInput = React.useRef<HTMLInputElement>(null)
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (files.length) addFiles(files)
  }
  return (
    <div className="pointer-events-none fixed inset-x-0 z-30 flex justify-center px-3" style={{ bottom: 'calc(var(--tabbar-height) + env(safe-area-inset-bottom) + 10px)' }}>
      <div className="pointer-events-auto flex h-[var(--capture-bar-height)] w-full max-w-lg items-center gap-0.5 rounded-full border border-default bg-elevated/95 pr-1 pl-1 shadow-float backdrop-blur-xl">
        <button type="button" onClick={() => openComposer()} className="flex h-full min-w-0 flex-1 items-center gap-3 rounded-full pr-2 pl-3 text-left">
          <Logo variant="mark" size={22} title="" />
          <span className="truncate text-[15px] text-muted">Capture anything…</span>
        </button>
        <button
          type="button"
          aria-label="Attach a file"
          onClick={() => {
            fileInput.current?.click()
            openComposer({ intent: 'attach' })
          }}
          className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted active:bg-elevated-hover"
        >
          <Paperclip className="size-[18px]" strokeWidth={1.75} aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Record a voice note"
          onClick={() => {
            audioInput.current?.click()
            openComposer({ intent: 'voice' })
          }}
          className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted active:bg-elevated-hover"
        >
          <Mic className="size-[18px]" strokeWidth={1.75} aria-hidden="true" />
        </button>
        <input ref={fileInput} type="file" multiple hidden tabIndex={-1} aria-hidden="true" onChange={pick} />
        <input ref={audioInput} type="file" accept="audio/*" capture="user" hidden tabIndex={-1} aria-hidden="true" onChange={pick} />
      </div>
    </div>
  )
}
