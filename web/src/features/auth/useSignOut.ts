import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import * as React from 'react'
import { api } from '@/lib/api/client'

/** useSignOut ends the session, drops every cached query and returns to the sign-in page. */
export function useSignOut() {
  const qc = useQueryClient()
  const navigate = useNavigate()
  return React.useCallback(async () => {
    try {
      await api('/auth/sign-out', { method: 'POST' })
    } catch {
      // Sign out locally even if the server is unreachable; the cookie expires on its own.
    } finally {
      qc.clear()
      void navigate({ to: '/sign-in', search: { error: undefined, next: undefined } })
    }
  }, [qc, navigate])
}
