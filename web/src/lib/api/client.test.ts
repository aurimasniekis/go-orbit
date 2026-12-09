import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, setCSRFToken } from './client'

afterEach(() => vi.restoreAllMocks())

describe('api client', () => {
  it('maps the error envelope and field errors', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: { code: 'validation_failed', message: 'Invalid', request_id: 'req_1', details: { fields: [{ field: 'name', location: 'body.name', message: 'required' }] } } }), { status: 422 }),
    )
    const err = (await api('/x', { method: 'POST', body: {} }).catch((e: unknown) => e)) as ApiError
    expect(err).toBeInstanceOf(ApiError)
    expect(err.code).toBe('validation_failed')
    expect(err.fieldErrors()).toEqual({ name: 'required' })
    expect(err.requestId).toBe('req_1')
  })
  it('sends the CSRF token and If-Match on writes', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 204 }))
    setCSRFToken('tok')
    await api('/x', { method: 'PATCH', body: { a: 1 }, ifMatch: '"r2"' })
    const init = f.mock.calls[0]![1]!
    const h = init.headers as Record<string, string>
    expect(h['X-CSRF-Token']).toBe('tok')
    expect(h['If-Match']).toBe('"r2"')
  })
  it('reports network failures as a typed error', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('failed'))
    const err = (await api('/x').catch((e: unknown) => e)) as ApiError
    expect(err.code).toBe('network_error')
  })
})
