import { Link, createFileRoute } from '@tanstack/react-router'
import { CircleCheck, Download, LogOut, Share, ShieldCheck, Smartphone } from 'lucide-react'
import { Avatar } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useSignOut } from '@/features/auth/useSignOut'
import { SettingsPage, SettingsSection } from '@/features/settings/SettingsPage'
import { useInstall } from '@/lib/install'
import { displayName, useSession } from '@/lib/session'

export const Route = createFileRoute('/_app/settings/profile')({ component: Profile })

function Profile() {
  const { data: s } = useSession()
  const signOut = useSignOut()
  const install = useInstall()
  const u = s?.user
  const name = displayName(u)
  return (
    <SettingsPage title="Profile" description="Your account and this device.">
      <SettingsSection title="Account">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <Avatar name={name || '?'} size="xl" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[16px] leading-6 font-semibold text-primary">{name}</p>
            <p className="truncate font-mono text-meta font-normal text-muted">@{u?.username}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Badge tone={u?.role === 'admin' ? 'accent' : 'neutral'} className="capitalize">
                {u?.role}
              </Badge>
              {u?.totp_enabled ? (
                <Badge tone="location">
                  <ShieldCheck aria-hidden="true" /> Two-factor on
                </Badge>
              ) : (
                <Badge tone="time">Two-factor off</Badge>
              )}
            </div>
          </div>
          <div className="flex gap-2 max-sm:flex-col">
            <Button asChild>
              <Link to="/settings/security">
                <ShieldCheck aria-hidden="true" /> Security
              </Link>
            </Button>
            <Button onClick={() => void signOut()}>
              <LogOut aria-hidden="true" /> Sign out
            </Button>
          </div>
        </div>
      </SettingsSection>

      <SettingsSection title="Install Orbit" description="Installed, Orbit opens full screen from your home screen or dock and can notify you.">
        {install.state === 'installed' && (
          <p className="flex items-center gap-2.5 text-[13px] text-secondary">
            <CircleCheck className="size-4 text-location-fg" aria-hidden="true" /> Orbit is installed on this device.
          </p>
        )}
        {install.state === 'promptable' && (
          <Button variant="primary" onClick={() => void install.prompt()}>
            <Download aria-hidden="true" /> Install Orbit
          </Button>
        )}
        {install.state === 'ios' && (
          <ol className="flex flex-col gap-2.5 text-[13px] leading-5 text-secondary">
            <li className="flex items-center gap-2.5">
              <Share className="size-4 shrink-0 text-accent-fg" strokeWidth={1.75} aria-hidden="true" /> Tap Share in Safari’s toolbar.
            </li>
            <li className="flex items-center gap-2.5">
              <Smartphone className="size-4 shrink-0 text-accent-fg" strokeWidth={1.75} aria-hidden="true" /> Choose “Add to Home Screen”, then open Orbit from there.
            </li>
          </ol>
        )}
        {install.state === 'unsupported' && <p className="text-[13px] leading-5 text-muted">Use your browser’s “Install app” menu item, or open Orbit in Safari on iPhone and add it to the home screen.</p>}
      </SettingsSection>
    </SettingsPage>
  )
}
