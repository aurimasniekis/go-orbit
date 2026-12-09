import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createRouter } from '@tanstack/react-router'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ApiError } from '@/lib/api/client'
import { qk } from '@/lib/api/queries'
import { refreshFromWorker, startOffline } from '@/lib/offline'
import { listenForWorkerMessages } from '@/lib/push'
import { installStandaloneViewport, installViewportDebug } from '@/lib/standalone'
import { registerServiceWorker } from '@/lib/sw-register'
import { routeTree } from './routeTree.gen'
import './styles/index.css'

/** A 401 on any request means the session ended: refresh it so the route guard sends the user to sign in. */
function onUnauthenticated(err: unknown) {
  if (err instanceof ApiError && err.status === 401) void queryClient.invalidateQueries({ queryKey: qk.session })
}

const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: onUnauthenticated }),
  mutationCache: new MutationCache({ onError: onUnauthenticated }),
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    },
  },
})

const router = createRouter({ routeTree, context: { queryClient }, defaultPreload: 'intent', scrollRestoration: true })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
  interface StaticDataRouteOption {
    /** Show the floating capture bar on phones (list screens). */
    captureBar?: boolean
  }
}

// When the session query flips to signed-out (expired cookie, sign-out in another tab), re-run the guards.
queryClient.getQueryCache().subscribe((e) => {
  if (e.type === 'updated' && e.query.queryKey[0] === qk.session[0]) {
    const s = e.query.state.data as { authenticated?: boolean } | undefined
    if (s && !s.authenticated && router.state.location.pathname !== '/sign-in') void router.invalidate()
  }
})

registerServiceWorker()
installStandaloneViewport()
installViewportDebug()

// Notification taps route the open window; replays by the worker refresh what is shown.
listenForWorkerMessages({ navigate: (url) => router.history.push(url), changed: () => void refreshFromWorker() })

// Restore the last-seen lists (offline reading) and start the write queue before the first route loads.
void startOffline(queryClient).finally(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={400} skipDelayDuration={200}>
          <RouterProvider router={router} />
        </TooltipProvider>
      </QueryClientProvider>
    </StrictMode>,
  ),
)
