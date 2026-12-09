import { createFileRoute, redirect } from '@tanstack/react-router'
import { homeSearch } from '@/features/notifications/deep-link'

export const Route = createFileRoute('/_app/')({
  // Keep ?item= (notification links are /?item=itm_…) so Today opens the inspector.
  validateSearch: homeSearch,
  beforeLoad: ({ search }) => {
    throw redirect({ to: '/today', search: homeSearch(search), replace: true })
  },
})
