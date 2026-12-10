import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect, isPhone } from './fixtures'

/** Seed data and helpers shared by the folder specs. */
// Screenshots are written only when ORBIT_SCREENSHOTS_DIR is set.
const SHOTS = process.env.ORBIT_SCREENSHOTS_DIR
export async function shot(page: Page, name: string) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await page.waitForTimeout(450) // let a sheet finish sliding in
  await page.screenshot({ path: path.join(SHOTS, `${isPhone(page) ? 'phone' : 'desktop'}-${name}.png`) })
}

/** call talks to the API from inside the page: Playwright's page.request is rejected by the CSRF origin check. */
export async function call<T = Record<string, unknown>>(page: Page, method: string, url: string, body?: unknown): Promise<T> {
  const r = await page.evaluate(
    async ([method, url, body]) => {
      const s = await (await fetch('/api/v1/session')).json()
      const res = await fetch(`/api/v1${url}`, { method, headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf_token ?? '' }, body: body ? JSON.stringify(body) : undefined })
      return { status: res.status, text: await res.text() }
    },
    [method, url, body ?? null] as const,
  )
  expect(r.status, `${method} ${url}: ${r.text}`).toBeLessThan(300)
  return (r.text ? JSON.parse(r.text) : {}) as T
}

export const view = (name: string, filter: string) => ({ name, slug: name.toLowerCase().replace(/\W+/g, '-'), icon: 'layers', description: '', filter, layout: 'list', group_by: '', sort: '', visible_fields: [], options: {}, shared_with: [] })

export interface Seed {
  trips: string
  japan: string
  flights: string
  hotels: string
}

/** seed makes Trips > Japan, the views Flights (in Japan) and Hotels (in Trips), and three items: one per view and one both match. */
export async function seed(page: Page, sfx = ''): Promise<Seed> {
  const trips = await call<{ id: string }>(page, 'POST', '/view-folders', { name: `Trips${sfx}`, icon: 'folder-heart' })
  const japan = await call<{ id: string }>(page, 'POST', '/view-folders', { name: `Japan${sfx}`, parent_id: trips.id })
  const flights = await call<{ id: string }>(page, 'POST', '/views', { ...view(`Flights${sfx}`, 'title contains "flight"'), folder_id: japan.id })
  const hotels = await call<{ id: string }>(page, 'POST', '/views', { ...view(`Hotels${sfx}`, 'title contains "hotel"'), folder_id: trips.id })
  for (const title of ['Book flight to Tokyo', 'Reserve hotel in Kyoto', 'Flight and hotel combo']) await call(page, 'POST', '/items', { title })
  return { trips: trips.id, japan: japan.id, flights: flights.id, hotels: hotels.id }
}

