import { Store } from '@tanstack/react-store'
import { ApiError } from '@/lib/api/client'

type Pending = { resolve: (ok: boolean) => void } | null

/** reauthStore holds the pending step-up request that ReauthDialog renders. */
export const reauthStore = new Store<{ pending: Pending }>({ pending: null })

/** requestReauth opens the dialog and resolves true once the user confirmed. */
export function requestReauth(): Promise<boolean> {
  // A second request while one is open shares the same dialog.
  const current = reauthStore.state.pending
  if (current) {
    return new Promise((resolve) => {
      reauthStore.setState(() => ({
        pending: {
          resolve: (ok) => {
            current.resolve(ok)
            resolve(ok)
          },
        },
      }))
    })
  }
  return new Promise((resolve) => reauthStore.setState(() => ({ pending: { resolve } })))
}

export function settleReauth(ok: boolean) {
  reauthStore.state.pending?.resolve(ok)
  reauthStore.setState(() => ({ pending: null }))
}

/**
 * withReauth runs fn; if the server answers reauth_required it asks the user
 * to confirm their identity and retries once.
 */
export async function withReauth<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof ApiError && e.code === 'reauth_required') {
      if (await requestReauth()) return fn()
    }
    throw e
  }
}
