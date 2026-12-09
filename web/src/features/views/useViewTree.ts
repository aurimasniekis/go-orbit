import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import { viewFoldersQuery } from '@/lib/api/queries'
import { useSession } from '@/lib/session'
import { buildViewTree, type ViewTree } from './tree'
import { useViews } from './useViews'

/** useViewTree nests your custom views and the folders you can see (see tree.ts). */
export function useViewTree(): ViewTree & { ready: boolean; me: string | undefined } {
  const views = useViews()
  const folders = useQuery(viewFoldersQuery)
  const { data: session } = useSession()
  const me = session?.user?.id
  const tree = React.useMemo(() => buildViewTree(views.custom, folders.data ?? [], me), [views.custom, folders.data, me])
  return { ...tree, ready: views.status !== 'loading' && !folders.isPending, me }
}
