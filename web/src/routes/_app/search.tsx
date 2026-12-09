import { createFileRoute } from '@tanstack/react-router'
import { SearchPage } from '@/features/search/SearchPage'
import { validateSearchParams } from '@/features/search/search-state'

// State lives in the URL: ?q=…&status=…&labels=…&tags=…&sort=…, plus ?item=itm_… for the inspector.
export const Route = createFileRoute('/_app/search')({
  validateSearch: validateSearchParams,
  component: SearchPage,
})
