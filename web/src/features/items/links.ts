import type { Item } from '@/lib/api/types'

/**
 * Link previews on items (core-api.md: item `links`, filled from the shared
 * preview cache; reading an item never fetches). Helpers shared by the
 * inspector, cards, rows and the composer.
 */

export type ItemLink = Item['links'][number]

/** linkHost is the URL's host without `www.` ("example.com"), or the URL itself when it does not parse. */
export function linkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/** linkTitle is what a preview leads with: the page title, else the site, else the host. */
export function linkTitle(l: Pick<ItemLink, 'url' | 'title' | 'site'>): string {
  return l.title?.trim() || l.site?.trim() || linkHost(l.url)
}

/** linkSite is the secondary line: the site name when it adds something to the title, else the host. */
export function linkSite(l: Pick<ItemLink, 'url' | 'title' | 'site'>): string {
  const host = linkHost(l.url)
  const site = l.site?.trim()
  return site && site !== l.title?.trim() && site.toLowerCase() !== host ? site : host
}

/**
 * previewImage returns an image URL the page may load. The server's CSP only
 * allows images from Orbit itself (`img-src 'self' data: blob:`), so a
 * preview image or favicon on another site cannot be shown until the server
 * serves them through its own origin; those are dropped here instead of
 * failing (and logging a CSP violation) in the browser.
 */
export function previewImage(url: string | undefined, origin: string = typeof location === 'undefined' ? '' : location.origin): string | undefined {
  if (!url) return undefined
  if (url.startsWith('data:image/')) return url
  try {
    const u = new URL(url, origin || undefined)
    return origin && u.origin === origin ? u.toString() : undefined
  } catch {
    return undefined
  }
}

/** safeHref keeps only http(s) links (an item's text is user content). */
export function safeHref(url: string): string | undefined {
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : undefined
  } catch {
    return undefined
  }
}
