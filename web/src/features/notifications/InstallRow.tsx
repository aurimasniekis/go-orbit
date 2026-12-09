import * as React from 'react'
import { Download, Share, SquarePlus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useInstall } from '@/lib/install'
import { cn } from '@/lib/utils'

const DISMISSED = 'orbit.install-dismissed'

function readDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISSED) === '1'
  } catch {
    return false
  }
}

/**
 * InstallRow offers to install Orbit: the browser's prompt on Android and
 * desktop Chrome, the Share → Add to Home Screen steps on iOS. Hidden when
 * Orbit already runs installed, where the browser cannot install it, and
 * once dismissed on this device.
 */
export function InstallRow({ className, hideOnIOS }: { className?: string; hideOnIOS?: boolean }) {
  const install = useInstall()
  const [dismissed, setDismissed] = React.useState(readDismissed)
  const [steps, setSteps] = React.useState(false)
  if (dismissed || install.state === 'installed' || install.state === 'unsupported' || (hideOnIOS && install.state === 'ios')) return null
  const dismiss = () => {
    try {
      localStorage.setItem(DISMISSED, '1')
    } catch {
      // Private mode: hidden for this visit only.
    }
    setDismissed(true)
  }
  return (
    <section aria-label="Install Orbit" className={cn('rounded-lg border border-accent/25 bg-surface p-3', className)}>
      <div className="flex items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent-fg">
          <Download className="size-4" strokeWidth={1.75} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] leading-5 text-primary md:text-[14px]">Install Orbit</p>
          <p className="text-meta font-normal text-muted">{install.state === 'ios' ? 'Full screen from your Home Screen, with notifications.' : 'Opens in its own window, with notifications.'}</p>
        </div>
        {install.state === 'promptable' ? (
          <Button variant="primary" onClick={() => void install.prompt()} className="pointer-coarse:h-11">
            Install
          </Button>
        ) : (
          <Button onClick={() => setSteps((v) => !v)} aria-expanded={steps} className="pointer-coarse:h-11">
            {steps ? 'Hide steps' : 'How'}
          </Button>
        )}
        <Button variant="ghost" size="icon" onClick={dismiss} aria-label="Dismiss install suggestion" className="pointer-coarse:size-11">
          <X aria-hidden="true" strokeWidth={1.75} />
        </Button>
      </div>
      {steps && install.state === 'ios' && (
        <ol className="mt-3 flex flex-col gap-2 border-t border-subtle pt-3 text-[14px] leading-5 text-secondary">
          <li className="flex items-center gap-2.5">
            <Share className="size-4 shrink-0 text-accent-fg" strokeWidth={1.75} aria-hidden="true" /> Tap Share in Safari’s toolbar.
          </li>
          <li className="flex items-center gap-2.5">
            <SquarePlus className="size-4 shrink-0 text-accent-fg" strokeWidth={1.75} aria-hidden="true" /> Choose “Add to Home Screen”, then open Orbit from there.
          </li>
        </ol>
      )}
    </section>
  )
}
