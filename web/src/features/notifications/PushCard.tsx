import * as React from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { BellOff, BellRing, CircleCheck, Laptop, Send, Share, Smartphone, SquarePlus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { ErrorState, Skeleton } from '@/components/ui/feedback'
import { Meta, SettingsList, SettingsRow, SettingsSection } from '@/features/settings/SettingsPage'
import { announce } from '@/lib/announce'
import { errorMessage } from '@/lib/api/client'
import { formatDate, relativeTime } from '@/lib/format'
import { disablePush, enablePush, forgetThisDevice, PushError } from '@/lib/push'
import { can, useSession } from '@/lib/session'
import { deletePushSubscription, notifyKeys, pushSubscriptionsQuery, sendTestPush, type PushSubscriptionInfo } from './api'
import { usePushDevice, type PushDevice } from './usePushDevice'

/** PushCard: web push on this device (a state machine), the account's devices and a test send. */
export function PushCard() {
  const qc = useQueryClient()
  const { data: s } = useSession()
  const canWrite = can(s, 'items.write')
  const device = usePushDevice()
  const subs = useQuery(pushSubscriptionsQuery)
  const [busy, setBusy] = React.useState<'enable' | 'disable' | 'test' | null>(null)
  const [removing, setRemoving] = React.useState<PushSubscriptionInfo>()

  const settle = async () => {
    await Promise.all([qc.invalidateQueries({ queryKey: notifyKeys.pushSubscriptions }), qc.invalidateQueries({ queryKey: notifyKeys.integrations })])
    await device.refresh()
  }

  const enable = () => {
    setBusy('enable')
    // enablePush asks for permission first thing, inside this tap.
    enablePush()
      .then(() => announce('Notifications are on for this device.', 'success'))
      .catch((e: unknown) => announce(e instanceof PushError ? e.message : `Could not turn on notifications: ${errorMessage(e)}`, 'error'))
      .finally(() => {
        setBusy(null)
        void settle()
      })
  }

  const disable = async () => {
    setBusy('disable')
    try {
      await disablePush()
      announce('Notifications are off for this device.')
    } catch (e) {
      announce(errorMessage(e), 'error')
    } finally {
      setBusy(null)
      await settle()
    }
  }

  const test = async () => {
    setBusy('test')
    try {
      const r = await sendTestPush()
      const total = r.results.length
      if (r.sent === total) announce(total === 1 ? 'Test notification sent.' : `Test notification sent to ${total} devices.`, 'success')
      else announce(`Sent to ${r.sent} of ${total} devices. The rest will retry.`, 'info')
    } catch (e) {
      announce(errorMessage(e), 'error')
    } finally {
      setBusy(null)
      void qc.invalidateQueries({ queryKey: notifyKeys.pushSubscriptions })
    }
  }

  const remove = async (sub: PushSubscriptionInfo) => {
    try {
      await deletePushSubscription(sub.id)
    } catch (e) {
      announce(errorMessage(e), 'error')
      throw e
    }
    if (sub.id === device.deviceId) await forgetThisDevice()
    announce(`“${sub.label || sub.endpoint_host}” no longer receives notifications.`)
    await settle()
  }

  const list = subs.data ?? []
  return (
    <SettingsSection title="Web push" description="Reminders as system notifications, with Done and Snooze 1h buttons where the device supports them.">
      <div className="flex flex-col gap-5">
        <DeviceState device={device} canWrite={canWrite} busy={busy} onEnable={enable} onDisable={() => void disable()} />
        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-meta text-secondary">Your devices</h3>
            {canWrite && list.length > 0 && (
              <Button size="md" onClick={() => void test()} disabled={busy !== null}>
                <Send aria-hidden="true" strokeWidth={1.75} /> {busy === 'test' ? 'Sending…' : 'Send test notification'}
              </Button>
            )}
          </div>
          {subs.isPending && <Skeleton className="h-14 rounded-lg" />}
          {subs.isError && (
            <div className="rounded-lg border border-subtle">
              <ErrorState title="Could not load devices" error={subs.error} onRetry={() => void subs.refetch()} className="py-8" />
            </div>
          )}
          {subs.data && list.length === 0 && <p className="rounded-lg border border-dashed border-default px-4 py-3.5 text-[13px] leading-5 text-muted">No device receives web push yet.</p>}
          {list.length > 0 && (
            <SettingsList label="Push devices" className="bg-canvas">
              {list.map((sub) => (
                <SettingsRow key={sub.id}>
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-md bg-elevated text-secondary">
                      {/iphone|ipad|android/i.test(sub.label) ? <Smartphone className="size-4" strokeWidth={1.75} aria-hidden="true" /> : <Laptop className="size-4" strokeWidth={1.75} aria-hidden="true" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 text-item text-primary">
                        <span className="truncate">{sub.label || 'Browser'}</span>
                        {sub.id === device.deviceId && <Badge tone="accent">This device</Badge>}
                      </p>
                      <Meta items={[<span className="font-mono">{sub.endpoint_host}</span>, sub.last_used_at ? `Last delivered ${relativeTime(sub.last_used_at)}` : 'Nothing delivered yet', `Added ${formatDate(sub.created_at)}`]} />
                    </div>
                  </div>
                  {canWrite && (
                    <Button variant="danger" onClick={() => setRemoving(sub)} aria-label={`Remove ${sub.label || sub.endpoint_host}`} className="self-start pointer-coarse:h-11 sm:self-center">
                      Remove
                    </Button>
                  )}
                </SettingsRow>
              ))}
            </SettingsList>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(undefined)}
        title={`Remove “${removing?.label || removing?.endpoint_host || ''}”?`}
        description="That device stops receiving notifications. You can turn them on again from it."
        confirmLabel="Remove device"
        tone="danger"
        onConfirm={() => (removing ? remove(removing) : undefined)}
      />
    </SettingsSection>
  )
}

function StateLine({ icon: Icon, tone, title, children }: { icon: typeof BellRing; tone: 'ok' | 'muted' | 'warn'; title: string; children?: React.ReactNode }) {
  const tile = tone === 'ok' ? 'bg-location-soft text-location-fg' : tone === 'warn' ? 'bg-time-soft text-time-fg' : 'bg-elevated text-secondary'
  return (
    <div className={`flex gap-3 ${children ? 'items-start' : 'items-center'}`}>
      <span className={`flex size-9 shrink-0 items-center justify-center rounded-md ${tile}`}>
        <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-item text-primary">{title}</p>
        {children && <div className="mt-0.5 text-[13px] leading-5 text-muted">{children}</div>}
      </div>
    </div>
  )
}

function DeviceState({
  device,
  canWrite,
  busy,
  onEnable,
  onDisable,
}: {
  device: PushDevice
  canWrite: boolean
  busy: string | null
  onEnable: () => void
  onDisable: () => void
}) {
  const enableButton = canWrite && (
    <Button variant="primary" size="lg" onClick={onEnable} disabled={busy !== null} className="w-full sm:w-auto">
      <BellRing aria-hidden="true" strokeWidth={1.75} /> {busy === 'enable' ? 'Turning on…' : 'Enable on this device'}
    </Button>
  )
  let body: React.ReactNode
  switch (device.state) {
    case 'loading':
      body = <Skeleton className="h-12 rounded-md" />
      break
    case 'needs-install':
      body = (
        <div className="flex flex-col gap-4">
          <StateLine icon={Smartphone} tone="warn" title="Add Orbit to your Home Screen first">
            iOS only delivers notifications to the installed app, not to Safari tabs.
          </StateLine>
          <ol aria-label="Add to Home Screen" className="flex flex-col gap-2 rounded-md border border-subtle bg-canvas p-3.5 text-[14px] leading-5 text-secondary">
            <li className="flex items-center gap-3">
              <StepNumber n={1} />
              <span>
                Tap <Share className="mx-0.5 inline size-4 align-[-3px] text-accent-fg" strokeWidth={1.75} role="img" aria-label="Share" /> in Safari’s toolbar.
              </span>
            </li>
            <li className="flex items-center gap-3">
              <StepNumber n={2} />
              <span>
                Choose <SquarePlus className="mx-0.5 inline size-4 align-[-3px] text-accent-fg" strokeWidth={1.75} aria-hidden="true" /> “Add to Home Screen”.
              </span>
            </li>
            <li className="flex items-center gap-3">
              <StepNumber n={3} />
              <span>Open Orbit from the Home Screen and come back to this page.</span>
            </li>
          </ol>
        </div>
      )
      break
    case 'unsupported':
      body = (
        <StateLine icon={BellOff} tone="muted" title="This browser cannot receive web push">
          {device.reason === 'worker' ? 'The Orbit service worker is not running here (development builds have none). Open the installed app or a production build.' : 'Use a current Chrome, Edge, Firefox or Safari, or Telegram below.'}
        </StateLine>
      )
      break
    case 'server-off':
      body = (
        <StateLine icon={BellOff} tone="muted" title="Web push is off on this server">
          An administrator can turn it on with <code className="font-mono text-secondary">push.enabled: true</code>.
        </StateLine>
      )
      break
    case 'default':
      body = (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <StateLine icon={BellRing} tone="muted" title="Not set up on this device">
            Your browser asks for permission once.
          </StateLine>
          {enableButton}
        </div>
      )
      break
    case 'denied':
      body = (
        <StateLine icon={BellOff} tone="warn" title="Notifications are blocked for Orbit">
          {device.ios ? (
            <>Open the iPhone Settings app, then Notifications → Orbit, and turn on Allow Notifications. Come back here afterwards.</>
          ) : (
            <>Open the site settings from the icon left of the address bar, set Notifications to Allow, then reload this page.</>
          )}
        </StateLine>
      )
      break
    case 'ready':
      body = (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <StateLine icon={BellRing} tone="muted" title="Allowed, but not connected">
            Notifications are allowed; this device is not registered with Orbit yet.
          </StateLine>
          {enableButton}
        </div>
      )
      break
    case 'subscribed':
      body = (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <StateLine icon={CircleCheck} tone="ok" title="This device receives notifications" />
          {canWrite && (
            <Button onClick={onDisable} disabled={busy !== null} className="w-full pointer-coarse:h-11 sm:w-auto">
              {busy === 'disable' ? 'Turning off…' : 'Turn off on this device'}
            </Button>
          )}
        </div>
      )
      break
  }
  return (
    <div role="group" aria-label="This device" data-push-state={device.state}>
      {body}
    </div>
  )
}

function StepNumber({ n }: { n: number }) {
  return <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-soft font-mono text-micro text-accent-fg">{n}</span>
}
