import { Navigate, createFileRoute } from '@tanstack/react-router'
import { ListGroup, ListRow } from '@/components/shell/ListGroup'
import { settingsNav, visible } from '@/components/shell/nav'
import { PageHeader } from '@/components/shell/PageHeader'
import { useIsMobile } from '@/lib/platform'
import { useSession } from '@/lib/session'

export const Route = createFileRoute('/_app/settings/')({ component: SettingsIndex })

/** Phones list the settings pages; desktop opens Profile (the sub-navigation is always visible there). */
function SettingsIndex() {
  const mobile = useIsMobile()
  const { data: s } = useSession()
  if (!mobile) return <Navigate to="/settings/profile" replace />
  return (
    <>
      <PageHeader title="Settings" back={{ to: '/more', label: 'More' }} />
      <ListGroup>
        {visible(settingsNav.items, s).map((n) => (
          <ListRow key={n.id} to={n.to} icon={n.icon} label={n.label} description={n.description} />
        ))}
      </ListGroup>
    </>
  )
}
