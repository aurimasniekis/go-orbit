import { Link, Outlet, createFileRoute } from '@tanstack/react-router'
import { settingsNav, visible } from '@/components/shell/nav'
import { PageContainer } from '@/components/shell/PageHeader'
import { useIsMobile } from '@/lib/platform'
import { useSession } from '@/lib/session'

export const Route = createFileRoute('/_app/settings')({ component: SettingsLayout })

/** Settings: a left sub-navigation on desktop; on phones a list (settings index) that opens each page. */
function SettingsLayout() {
  const mobile = useIsMobile()
  const { data: s } = useSession()
  if (mobile)
    return (
      <PageContainer>
        <Outlet />
      </PageContainer>
    )
  return (
    <PageContainer>
      <div className="flex gap-10 pt-9 xl:gap-14">
        <nav aria-label="Settings" className="sticky top-9 w-44 shrink-0 self-start">
          <p className="mb-2 px-2.5 text-micro text-muted">Settings</p>
          <ul className="flex flex-col gap-px">
            {visible(settingsNav.items, s).map((n) => (
              <li key={n.id}>
                <Link
                  to={n.to}
                  className="group flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[14px] font-medium text-secondary transition-colors duration-150 ease-orbit hover:bg-surface-hover hover:text-primary data-[status=active]:bg-surface-hover data-[status=active]:text-primary"
                >
                  <n.icon className="size-4 text-muted group-data-[status=active]:text-accent-fg" strokeWidth={1.75} aria-hidden="true" />
                  {n.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="min-w-0 max-w-[760px] flex-1">
          <Outlet />
        </div>
      </div>
    </PageContainer>
  )
}
