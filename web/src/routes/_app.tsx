import { Outlet, createFileRoute, redirect } from '@tanstack/react-router'
import { AppShell } from '@/components/shell/AppShell'
import { ReauthDialog } from '@/features/auth/ReauthDialog'
import { LabelKeyEditorHost } from '@/features/labels/LabelKeySheet'
import { sessionQuery, useSession } from '@/lib/session'
import { useLiveUpdates } from '@/lib/watch-sync'

/** _app guards every signed-in page: no session, or an incomplete sign-in, goes to /sign-in. */
export const Route = createFileRoute('/_app')({
  beforeLoad: async ({ context, location }) => {
    const s = await context.queryClient.ensureQueryData(sessionQuery)
    if (!s.authenticated || s.limit) {
      throw redirect({ to: '/sign-in', search: { next: location.href, error: undefined } })
    }
  },
  component: AppLayout,
})

function AppLayout() {
  const { data: s } = useSession()
  // One live-changes stream for every signed-in screen.
  useLiveUpdates()
  return (
    <AppShell>
      <Outlet />
      <ReauthDialog hasPassword={s?.user?.password_set ?? true} />
      <LabelKeyEditorHost />
    </AppShell>
  )
}
