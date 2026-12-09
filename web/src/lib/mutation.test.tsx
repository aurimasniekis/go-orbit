import * as React from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useOrbitMutation } from './mutation'

vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }) }))

function setup(forget: boolean) {
  const qc = new QueryClient()
  const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  const handed = vi.fn()
  const hook = renderHook(
    () => useOrbitMutation({ mutationFn: async () => ({ client_secret: 'orbit-secret-value' }), forget, onSuccess: handed }),
    { wrapper },
  )
  return { qc, hook, handed }
}

describe('useOrbitMutation forget', () => {
  it('keeps no result once it was handed over', async () => {
    const { qc, hook, handed } = setup(true)
    let out: unknown
    await act(async () => {
      out = await hook.result.current.mutateAsync()
    })
    expect(out).toEqual({ client_secret: 'orbit-secret-value' })
    expect(handed).toHaveBeenCalledWith({ client_secret: 'orbit-secret-value' }, undefined)
    await waitFor(() => expect(hook.result.current.data).toBeUndefined())
    expect(JSON.stringify(qc.getMutationCache().getAll().map((m) => m.state.data))).not.toContain('orbit-secret-value')
  })
  it('keeps the result by default', async () => {
    const { hook } = setup(false)
    await act(async () => {
      await hook.result.current.mutateAsync()
    })
    expect(hook.result.current.data).toEqual({ client_secret: 'orbit-secret-value' })
  })
})
