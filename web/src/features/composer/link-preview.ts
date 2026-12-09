import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, ApiError } from '@/lib/api/client'
import type { components } from '@/lib/api/schema.gen'

export type LinkPreviewResult = components['schemas']['Preview']

/** How long the composer waits after typing stops before asking for a preview. */
export const PREVIEW_DEBOUNCE_MS = 600

/**
 * The server can turn previews off (404 `link_previews_disabled`) or limit
 * fetches per user (429 `rate_limited`, `details.retry_after_seconds`). Both
 * are remembered for the page's lifetime so the composer stops asking and
 * shows the plain host chip instead.
 */
const limits = { disabled: false, until: 0 }

/** previewsPaused reports whether the composer should not ask for a preview now. */
export function previewsPaused(now = Date.now()): boolean {
  return limits.disabled || now < limits.until
}

/** resetPreviewLimits is for tests. */
export function resetPreviewLimits() {
  limits.disabled = false
  limits.until = 0
}

/**
 * fetchLinkPreview asks the server for a URL's preview (`POST /links/preview`).
 * A failed preview is a normal answer (`status: "failed"`); null means "no
 * preview" for any other reason (previews off, rate limited, an error).
 */
export async function fetchLinkPreview(url: string, signal?: AbortSignal): Promise<LinkPreviewResult | null> {
  if (previewsPaused()) return null
  try {
    return await api<LinkPreviewResult>('/links/preview', { method: 'POST', body: { url }, signal })
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.status === 404 && e.code === 'link_previews_disabled') limits.disabled = true
      if (e.status === 429) {
        const s = Number((e.details as { retry_after_seconds?: unknown } | undefined)?.retry_after_seconds)
        limits.until = Date.now() + (Number.isFinite(s) && s > 0 ? s : 60) * 1000
      }
      return null
    }
    if (signal?.aborted) throw e
    return null
  }
}

/** useSettled returns `value` once it has stayed the same for `ms` (undefined until then). */
function useSettled(value: string | undefined, ms: number): string | undefined {
  const [v, setV] = React.useState<string | undefined>(undefined)
  React.useEffect(() => {
    if (value === undefined) {
      setV(undefined)
      return
    }
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

/**
 * useLinkPreview previews the first link typed in the composer, once typing
 * has paused. Changing or removing the link cancels a request in flight (the
 * query loses its observer and its signal aborts). Results are cached per URL
 * for the session, so going back to a link does not ask again. It returns
 * the preview only when it succeeded; anything else keeps the host chip.
 */
export function useLinkPreview(url: string | undefined): LinkPreviewResult | undefined {
  const settled = useSettled(url, PREVIEW_DEBOUNCE_MS)
  const q = useQuery({
    queryKey: ['links', 'preview', settled],
    queryFn: ({ signal }) => fetchLinkPreview(settled!, signal),
    enabled: !!settled && settled === url && !previewsPaused(),
    staleTime: Infinity,
    gcTime: 30 * 60_000,
    retry: false,
  })
  const p = settled === url ? q.data : undefined
  return p && p.status === 'ok' && (p.title || p.site_name) ? p : undefined
}
