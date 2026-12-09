import { createFileRoute } from '@tanstack/react-router'
import { validateItemSearch } from '@/features/items/inspector-route'
import { ViewPage } from '@/features/views/ViewPage'

export const Route = createFileRoute('/_app/views/$slug')({
  staticData: { captureBar: true },
  // ?item=itm_… opens the inspector (linkable; Back closes it).
  validateSearch: validateItemSearch,
  component: CustomView,
})

function CustomView() {
  const { slug } = Route.useParams()
  return <ViewPage key={slug} slug={slug} />
}
