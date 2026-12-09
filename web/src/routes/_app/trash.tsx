import { createFileRoute } from '@tanstack/react-router'
import { validateItemSearch } from '@/features/items/inspector-route'
import { TrashPage } from '@/features/trash/TrashPage'

// ?item=itm_… opens the trashed item (read-only, with a Restore banner); Back closes it.
export const Route = createFileRoute('/_app/trash')({ validateSearch: validateItemSearch, component: TrashPage })
