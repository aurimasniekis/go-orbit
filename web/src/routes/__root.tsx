import * as React from 'react'
import { Link, Outlet, createRootRouteWithContext } from '@tanstack/react-router'
import type { QueryClient } from '@tanstack/react-query'
import { Compass } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/feedback'
import { Toaster } from '@/components/ui/toaster'

// Router and Query devtools load only in development builds.
const Devtools = import.meta.env.DEV ? React.lazy(() => import('@/components/dev/Devtools')) : () => null

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: () => (
    <>
      <Outlet />
      <Toaster />
      <React.Suspense>
        <Devtools />
      </React.Suspense>
    </>
  ),
  notFoundComponent: () => (
    <main id="main" className="flex min-h-dvh items-center justify-center">
      <EmptyState
        icon={Compass}
        title="This page drifted out of orbit."
        description="The address may be mistyped, or the page moved."
        action={
          <Button asChild variant="primary">
            <Link to="/today">Go to Today</Link>
          </Button>
        }
      />
    </main>
  ),
})
