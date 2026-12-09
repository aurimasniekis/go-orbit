import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { announce } from './announce'
import { errorMessage } from './api/client'
import { withReauth } from '@/features/auth/reauth'

interface Opts<V, D> {
  mutationFn: (vars: V) => Promise<D>
  /** Query key prefixes invalidated after success (see qk in lib/api/queries.ts). */
  invalidate?: QueryKey[]
  /** Announced on success; never shown before the server confirmed. */
  success?: string | ((data: D, vars: V) => string)
  /** Retry once after re-authentication when the server requires it. */
  reauth?: boolean
  /** Errors are announced unless the caller shows them inline. */
  silentErrors?: boolean
  onSuccess?: (data: D, vars: V) => void
  /** Drop the result from the mutation cache once handled, for results that carry a secret shown once. */
  forget?: boolean
}

/** useOrbitMutation wraps useMutation with save announcements, re-auth and cache invalidation. */
export function useOrbitMutation<V = void, D = unknown>(o: Opts<V, D>) {
  const qc = useQueryClient()
  const m: { reset?: () => void } = {}
  const mutation = useMutation<D, Error, V>({
    gcTime: o.forget ? 0 : undefined,
    mutationFn: (v) => (o.reauth ? withReauth(() => o.mutationFn(v)) : o.mutationFn(v)),
    onSuccess: async (data, vars) => {
      await Promise.all((o.invalidate ?? []).map((k) => qc.invalidateQueries({ queryKey: k })))
      if (o.success) announce(typeof o.success === 'function' ? o.success(data, vars) : o.success, 'success')
      o.onSuccess?.(data, vars)
      if (o.forget) m.reset?.()
    },
    onError: (e) => {
      if (!o.silentErrors) announce(errorMessage(e), 'error')
    },
  })
  m.reset = mutation.reset
  return mutation
}
