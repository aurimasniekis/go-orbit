import { SettingsPage } from '@/features/settings/SettingsPage'
import { ChannelsCard } from './ChannelsCard'
import { InstallRow } from './InstallRow'
import { IntegrationsCard } from './IntegrationsCard'
import { PushCard } from './PushCard'
import { TelegramCard } from './TelegramCard'

/** NotificationsPage: Settings → Notifications (channels, web push on this device, Telegram, integrations). */
export function NotificationsPage() {
  return (
    <SettingsPage title="Notifications" description="Reminders on this device, in Telegram, or both.">
      {/* On iPhone the web push card carries the Add to Home Screen steps itself. */}
      <InstallRow hideOnIOS />
      <ChannelsCard />
      <PushCard />
      <TelegramCard />
      <IntegrationsCard />
    </SettingsPage>
  )
}
