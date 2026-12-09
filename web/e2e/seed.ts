import { expect, type APIRequestContext, type Page } from '@playwright/test'
import { at, iso } from './time'

/**
 * Seed data for the items e2e: label keys, a custom view and a dozen varied
 * items (labels, tags, places, dates, images, audio, a PDF, assistant
 * captures through MCP), created through the real API with the signed-in
 * browser session (and an API token for MCP).
 */

export interface Api {
  req: APIRequestContext
  base: string
  csrf: string
  token?: string
}

export async function api(page: Page): Promise<Api> {
  const base = new URL(page.url()).origin
  const s = await page.request.get(`${base}/api/v1/session`)
  const body = (await s.json()) as { csrf_token: string }
  return { req: page.request, base, csrf: body.csrf_token }
}

function headers(a: Api, extra: Record<string, string> = {}) {
  return { 'X-CSRF-Token': a.csrf, Origin: a.base, 'Content-Type': 'application/json', ...extra }
}

export async function post<T = Record<string, unknown>>(a: Api, path: string, data: unknown): Promise<T> {
  const r = await a.req.post(`${a.base}/api/v1${path}`, { headers: headers(a), data })
  expect(r.status(), `${path}: ${await r.text()}`).toBeLessThan(300)
  return (await r.json()) as T
}

export async function put<T = Record<string, unknown>>(a: Api, path: string, data: unknown): Promise<T> {
  const r = await a.req.put(`${a.base}/api/v1${path}`, { headers: headers(a), data })
  expect(r.status(), `${path}: ${await r.text()}`).toBeLessThan(300)
  return (await r.json()) as T
}

/** mcpCreate creates an item the way an assistant does (source "mcp", lands in the Inbox). */
export async function mcpCreate(a: Api, body: Record<string, unknown>): Promise<{ id: string }> {
  if (!a.token) {
    const t = await post<{ token: string }>(a, '/tokens', { name: 'assistant', grants: ['items.read', 'items.write'] })
    a.token = t.token
  }
  const r = await a.req.post(`${a.base}/api/v1/mcp`, {
    headers: { Authorization: `Bearer ${a.token}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_item', arguments: { body } } },
  })
  expect(r.status()).toBe(200)
  const res = (await r.json()) as { result: { structuredContent: { id: string } } }
  return res.result.structuredContent
}

export async function upload(a: Api, itemId: string, filename: string, mime: string, bytes: Buffer) {
  const r = await a.req.post(`${a.base}/api/v1/attachments?filename=${encodeURIComponent(filename)}&item_id=${itemId}`, {
    headers: { 'X-CSRF-Token': a.csrf, Origin: a.base, 'Content-Type': mime },
    data: bytes,
  })
  expect(r.status(), await r.text()).toBe(201)
}

/** image renders a small illustrative PNG in the page (gradient + simple shapes). */
async function image(page: Page, kind: 'faucet' | 'ryokan' | 'shelf' | 'headphones'): Promise<Buffer> {
  const b64 = await page.evaluate((k) => {
    const c = document.createElement('canvas')
    c.width = 480
    c.height = 360
    const g = c.getContext('2d')!
    const palettes: Record<string, [string, string, string]> = {
      faucet: ['#1d2b3a', '#3b5878', '#c9d6e3'],
      ryokan: ['#2b1d3a', '#c2563a', '#f2c46d'],
      shelf: ['#2a211a', '#7a5434', '#e5d3b3'],
      headphones: ['#16181d', '#2c313c', '#9aa3b5'],
    }
    const [a, b, fg] = palettes[k]!
    const grad = g.createLinearGradient(0, 0, 480, 360)
    grad.addColorStop(0, a)
    grad.addColorStop(1, b)
    g.fillStyle = grad
    g.fillRect(0, 0, 480, 360)
    g.fillStyle = fg
    g.globalAlpha = 0.85
    if (k === 'faucet') {
      g.fillRect(150, 120, 180, 26)
      g.fillRect(300, 120, 26, 110)
      g.beginPath()
      g.arc(313, 262, 12, 0, Math.PI * 2)
      g.fill()
    } else if (k === 'ryokan') {
      g.beginPath()
      g.moveTo(120, 220)
      g.lineTo(240, 120)
      g.lineTo(360, 220)
      g.fill()
      g.fillRect(150, 220, 180, 90)
      g.beginPath()
      g.arc(380, 90, 34, 0, Math.PI * 2)
      g.fill()
    } else if (k === 'shelf') {
      g.fillRect(80, 200, 320, 34)
      g.fillRect(120, 140, 36, 60)
      g.fillRect(170, 160, 60, 40)
    } else {
      g.lineWidth = 26
      g.strokeStyle = fg
      g.beginPath()
      g.arc(240, 210, 110, Math.PI, 0)
      g.stroke()
      g.fillRect(110, 200, 50, 90)
      g.fillRect(320, 200, 50, 90)
    }
    return c.toDataURL('image/png').split(',')[1]!
  }, kind)
  return Buffer.from(b64, 'base64')
}

/** wav is a one-second 440 Hz tone (16-bit mono PCM). */
function wav(seconds = 2): Buffer {
  const rate = 8000
  const n = rate * seconds
  const buf = Buffer.alloc(44 + n * 2)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + n * 2, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(rate, 24)
  buf.writeUInt32LE(rate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 8000 * (1 - i / n)), 44 + i * 2)
  return buf
}

const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
)

/** local is an RFC 3339 instant for wall-clock h:m in the demo's timezone, `days` after today (see time.ts). */
const local = (days: number, h: number, m = 0) => iso(at(days, h, m))

/** ensureKey creates a label key unless it exists (create-or-get), so seeding can run more than once. */
export async function ensureKey(a: Api, body: Record<string, unknown>) {
  const r = await a.req.get(`${a.base}/api/v1/label-keys`)
  const keys = ((await r.json()) as { items: { key: string }[] }).items
  if (!keys.some((k) => k.key === body.key)) await post(a, '/label-keys', body)
}

export interface Seeded {
  ids: Record<string, string>
}

/** seedItems creates the label keys, the "Priorities" view and the items (once per server: the specs check for the view first). Dates are relative to today. */
export async function seedItems(page: Page): Promise<Seeded> {
  const a = await api(page)
  await ensureKey(a, {
    key: 'urgency',
    name: 'Urgency',
    type: 'enum',
    icon: 'flame',
    values: [
      { value: 'high', name: 'High', color: 'urgent' },
      { value: 'medium', name: 'Medium', color: 'time' },
      { value: 'low', name: 'Low', color: 'neutral' },
    ],
  })
  await ensureKey(a, {
    key: 'project',
    name: 'Project',
    type: 'enum',
    icon: 'folder',
    values: [
      { value: 'home', name: 'Home', color: 'primary' },
      { value: 'travel', name: 'Travel', color: 'mcp' },
      { value: 'diy', name: 'DIY', color: 'location' },
      { value: 'errands', name: 'Errands', color: 'neutral' },
    ],
  })
  await ensureKey(a, { key: 'effort', name: 'Effort', type: 'duration', icon: 'clock' })
  await post(a, '/views', {
    name: 'Priorities',
    slug: 'priorities',
    icon: 'flame',
    description: 'Everything open, by urgency.',
    filter: 'status != "done" && status != "archived"',
    layout: 'list',
    group_by: 'labels.urgency',
    sort: 'due_at:asc',
    visible_fields: ['labels', 'tags', 'due_at', 'attachments', 'source'],
  })

  const ids: Record<string, string> = {}
  const mk = async (key: string, body: Record<string, unknown>) => (ids[key] = (await post<{ id: string }>(a, '/items', body)).id)
  await mk('faucet', {
    title: 'Fix leaky kitchen faucet',
    body_md: 'Drips every few seconds. The **washer kit** is under the sink; check the cartridge too.',
    labels: { urgency: 'high', project: 'home', effort: '45m' },
    tags: ['plumbing'],
    due_at: local(0, 18),
  })
  await mk('insurance', {
    title: 'Review home insurance policy',
    body_md: 'Renewal letter attached. Compare with last year before it auto-renews.',
    labels: { urgency: 'high', project: 'home' },
    tags: ['admin'],
    due_at: local(-3, 12),
  })
  await mk('passport', { title: 'Renew passport before Tokyo trip', body_md: 'Expires in March; six months buffer needed.', labels: { urgency: 'high', project: 'travel' }, tags: ['admin', 'travel'], due_at: local(5, 9) })
  await mk('groceries', {
    title: 'Pick up oat milk & sourdough',
    body_md: 'Oat milk (1), sourdough (1), eggs (6)',
    labels: { urgency: 'medium', project: 'errands' },
    tags: ['groceries'],
    place: { name: 'Rimi Gedimino', address: 'Gedimino pr. 9, Vilnius', lat: 54.6872, lng: 25.2797 },
    due_at: local(0, 17, 30),
  })
  await mk('dentist', { title: 'Call dentist for a check-up', labels: { urgency: 'medium' }, tags: ['health'], due_at: local(1, 10) })
  await mk('hike', {
    title: 'Plan weekend hike in Trakai',
    body_md: 'Loop around Lake Galvė, about 12 km. Pack lunch.',
    labels: { urgency: 'low', effort: '2h' },
    tags: ['outdoors'],
    start_at: local(6, 9),
    end_at: local(6, 15),
  })
  await mk('shelf', { title: 'Sketch floating walnut shelf', body_md: 'Hidden brackets, 90 cm wide.', labels: { urgency: 'low', project: 'diy' }, tags: ['woodworking'] })
  await mk('filter', { title: 'Order replacement filter for the hood', status: 'in_progress', labels: { urgency: 'low', project: 'home' } })
  await mk('library', { title: 'Return library books', tags: ['errands'], due_at: local(0, 19) })
  await mk('ramen', { title: 'Try the new ramen place', body_md: 'Friends recommended the spicy miso.', tags: ['food'], place: { name: 'Ramen Bar', address: 'Vokiečių g. 4' } })

  ids.ryokan = (
    await mcpCreate(a, {
      title: 'Book ryokan in Kyoto for March',
      body_md: 'Traditional ryokan with an onsen. Hoshinoya or similar, 2 nights.',
      labels: { urgency: 'medium', project: 'travel' },
      tags: ['travel'],
      source_meta: { agent: 'claude', conversation: 'trip planning' },
    })
  ).id
  ids.sale = (
    await mcpCreate(a, {
      title: 'Sony WH-1000XM5 flash sale',
      body_md: 'Best price of the year: 50 € off. Sale ends tonight.',
      labels: { urgency: 'low' },
      tags: ['shopping'],
      due_at: local(0, 14),
      source_meta: { agent: 'claude' },
    })
  ).id

  await upload(a, ids.faucet!, 'faucet.png', 'image/png', await image(page, 'faucet'))
  await upload(a, ids.ryokan!, 'ryokan.png', 'image/png', await image(page, 'ryokan'))
  await upload(a, ids.shelf!, 'shelf-sketch.png', 'image/png', await image(page, 'shelf'))
  await upload(a, ids.sale!, 'headphones.png', 'image/png', await image(page, 'headphones'))
  await upload(a, ids.shelf!, 'bracket-idea.wav', 'audio/wav', wav())
  await upload(a, ids.insurance!, 'renewal-letter.pdf', 'application/pdf', PDF)
  return { ids }
}
