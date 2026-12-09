import { expect, type Page } from '@playwright/test'
import { api, ensureKey, post, type Api } from './seed'
import { at, iso } from './time'

/**
 * Seed data for the layouts e2e: a shopping list with aisles and quantities,
 * a Rome trip across a week (flights, a multi-day hotel stay, places), a
 * moodboard of images at varied aspect ratios with a voice note that carries
 * a waveform, and project work in every status. Label keys are created only
 * when missing; `store` is left out on purpose so the Groceries template has
 * a key to create.
 */

/** local is an RFC 3339 instant for wall-clock h:m in Europe/Vilnius, `days` after today (see time.ts). */
const local = (days: number, h: number, m = 0) => iso(at(days, h, m))

/** picture renders a PNG of the given size in the page: a gradient with soft shapes. */
async function picture(page: Page, w: number, h: number, hue: number): Promise<Buffer> {
  const b64 = await page.evaluate(
    ([w, h, hue]) => {
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      const g = c.getContext('2d')!
      const grad = g.createLinearGradient(0, 0, w, h)
      grad.addColorStop(0, `hsl(${hue} 45% 22%)`)
      grad.addColorStop(1, `hsl(${(hue + 40) % 360} 55% 48%)`)
      g.fillStyle = grad
      g.fillRect(0, 0, w, h)
      g.globalAlpha = 0.55
      g.fillStyle = `hsl(${(hue + 180) % 360} 60% 80%)`
      g.beginPath()
      g.arc(w * 0.68, h * 0.34, Math.min(w, h) * 0.18, 0, Math.PI * 2)
      g.fill()
      g.globalAlpha = 0.35
      g.fillRect(0, h * 0.72, w, h * 0.28)
      return c.toDataURL('image/png').split(',')[1]!
    },
    [w, h, hue] as const,
  )
  return Buffer.from(b64, 'base64')
}

function wav(seconds = 3): Buffer {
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
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 330 * i) / rate) * 6000 * Math.abs(Math.sin(i / 1800))), 44 + i * 2)
  return buf
}

async function upload(a: Api, itemId: string, filename: string, mime: string, bytes: Buffer): Promise<{ id: string; revision: number }> {
  const r = await a.req.post(`${a.base}/api/v1/attachments?filename=${encodeURIComponent(filename)}&item_id=${itemId}`, {
    headers: { 'X-CSRF-Token': a.csrf, Origin: a.base, 'Content-Type': mime },
    data: bytes,
  })
  expect(r.status(), await r.text()).toBe(201)
  return (await r.json()) as { id: string; revision: number }
}

export interface LayoutSeed {
  ids: Record<string, string>
}

export async function seedLayouts(page: Page): Promise<LayoutSeed> {
  const a = await api(page)
  await ensureKey(a, {
    key: 'aisle',
    name: 'Aisle',
    type: 'enum',
    icon: 'shopping-cart',
    values: [
      { value: 'produce', name: 'Produce', color: 'location' },
      { value: 'bakery', name: 'Bakery', color: 'time' },
      { value: 'dairy', name: 'Dairy', color: 'primary' },
      { value: 'meat', name: 'Meat & fish', color: 'urgent' },
      { value: 'pantry', name: 'Pantry', color: 'neutral' },
      { value: 'frozen', name: 'Frozen', color: 'primary' },
      { value: 'household', name: 'Household', color: 'mcp' },
    ],
  })
  await ensureKey(a, { key: 'qty', name: 'Quantity', type: 'text', icon: 'hash' })
  await ensureKey(a, { key: 'trip', name: 'Trip', type: 'text', icon: 'plane' })
  await ensureKey(a, {
    key: 'booking',
    name: 'Booking',
    type: 'enum',
    icon: 'ticket',
    values: [
      { value: 'flight', name: 'Flight', color: 'primary' },
      { value: 'stay', name: 'Stay', color: 'mcp' },
      { value: 'activity', name: 'Activity', color: 'location' },
      { value: 'food', name: 'Food', color: 'time' },
      { value: 'transport', name: 'Transport', color: 'neutral' },
    ],
  })

  await ensureKey(a, {
    key: 'project',
    name: 'Project',
    type: 'enum',
    icon: 'folder',
    values: [
      { value: 'home', name: 'Home', color: 'primary' },
      { value: 'work', name: 'Work', color: 'mcp' },
      { value: 'personal', name: 'Personal', color: 'location' },
    ],
  })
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
  await ensureKey(a, { key: 'collection', name: 'Collection', type: 'text', icon: 'palette' })

  const ids: Record<string, string> = {}
  const mk = async (key: string, body: Record<string, unknown>) => (ids[key] = (await post<{ id: string }>(a, '/items', body)).id)

  // Groceries: aisles in walking order, quantities, one without an aisle, two already in the basket.
  const g = (title: string, aisle: string | null, qty?: string, extra: Record<string, unknown> = {}) =>
    mk(`g:${title}`, { title, tags: ['groceries'], labels: { ...(aisle ? { aisle } : {}), ...(qty ? { qty } : {}) }, ...extra })
  await g('Bananas', 'produce', '6')
  await g('Avocados', 'produce', '2')
  await g('Cherry tomatoes', 'produce', '250 g')
  await g('Sourdough loaf', 'bakery', '1')
  await g('Croissants', 'bakery', '4')
  await g('Oat milk', 'dairy', '2 l')
  await g('Greek yogurt', 'dairy', '500 g', { body_md: 'The plain one, not the honey kind.' })
  await g('Salmon fillet', 'meat', '400 g')
  await g('Basmati rice', 'pantry', '1 kg')
  await g('Frozen peas', 'frozen')
  await g('Dish soap', 'household')
  await g('Olive oil', null, '1 bottle')
  for (const t of ['Avocados', 'Croissants']) await post(a, `/items/${ids[`g:${t}`]}/complete`, {})

  // A week in Rome: flights, a stay spanning four nights, activities with places, and an undated to-do.
  const trip = (key: string, body: Record<string, unknown>) => mk(key, { ...body, labels: { trip: 'Rome', ...(body.labels as object) } })
  await trip('exchange', { title: 'Exchange euros', labels: { booking: 'transport' }, start_at: local(0, 17), place: { name: 'Gedimino pr. 20', address: 'Vilnius' } })
  await trip('flight-out', {
    title: 'Flight VNO → FCO',
    body_md: 'Ryanair FR 7031, seat 14C. Check in opens 48 h before.',
    labels: { booking: 'flight' },
    start_at: local(3, 7, 10),
    end_at: local(3, 9, 5),
    place: { name: 'Vilnius Airport', address: 'Rodūnios kl. 10A, Vilnius' },
  })
  await trip('hotel', {
    title: 'Hotel Artemide',
    body_md: 'Superior double, breakfast included. Late check-out asked.',
    labels: { booking: 'stay' },
    start_at: local(3, 15),
    end_at: local(7, 11),
    place: { name: 'Hotel Artemide', address: 'Via Nazionale 22, Roma' },
  })
  await trip('colosseum', { title: 'Colosseum underground tour', labels: { booking: 'activity' }, start_at: local(4, 10), end_at: local(4, 12, 30), place: { name: 'Colosseo', address: 'Piazza del Colosseo, Roma' } })
  await trip('roscioli', { title: 'Dinner at Roscioli', body_md: 'Carbonara. Table for two.', labels: { booking: 'food' }, start_at: local(4, 20, 30), place: { name: 'Roscioli', address: 'Via dei Giubbonari 21, Roma' } })
  await trip('vatican', { title: 'Vatican Museums', labels: { booking: 'activity' }, start_at: local(5, 9), place: { name: 'Musei Vaticani', address: 'Viale Vaticano, Roma' } })
  await trip('trastevere', { title: 'Walk around Trastevere', labels: { booking: 'activity' }, start_at: local(6, 0), all_day: true })
  await trip('flight-back', { title: 'Flight FCO → VNO', labels: { booking: 'flight' }, start_at: local(7, 13, 40), end_at: local(7, 17, 35), place: { name: 'Fiumicino', address: 'Roma' } })
  await trip('adapter', { title: 'Pack travel adapters', labels: { booking: 'transport' } })

  // Moodboard: images at natural aspect ratios (portrait, landscape, square, tall, wide), a voice note, a quote.
  const mood = [
    ['mood-portrait', 'Terracotta stairwell', 360, 540, 12],
    ['mood-landscape', 'Morning over the Tiber', 640, 360, 205],
    ['mood-square', 'Glazed tiles', 480, 480, 170],
    ['mood-tall', 'Cypress row', 300, 620, 110],
    ['mood-wide', 'Gallery wall idea', 720, 300, 280],
    ['mood-two', 'Linen and oak samples', 520, 400, 35],
  ] as const
  for (const [key, title, w, h, hue] of mood) {
    await mk(key, { title, labels: { collection: 'Living room' }, tags: ['moodboard'] })
    await upload(a, ids[key]!, `${key}.png`, 'image/png', await picture(page, w, h, hue))
  }
  await upload(a, ids['mood-two']!, 'oak.png', 'image/png', await picture(page, 400, 400, 60))
  await mk('voice', { title: 'Voice note: lamp ideas', body_md: 'Recorded at the flea market.', labels: { collection: 'Living room' } })
  const audio = await upload(a, ids.voice!, 'lamp-ideas.wav', 'audio/wav', wav())
  const waveform = Array.from({ length: 64 }, (_, i) => Math.round((0.25 + 0.7 * Math.abs(Math.sin(i / 3.2)) * (1 - i / 90)) * 100) / 100)
  const r = await a.req.patch(`${a.base}/api/v1/attachments/${audio.id}`, {
    headers: { 'X-CSRF-Token': a.csrf, Origin: a.base, 'Content-Type': 'application/json', 'If-Match': `"r${audio.revision}"` },
    data: { meta: { waveform, duration_sec: 3 } },
  })
  expect(r.status(), await r.text()).toBeLessThan(300)

  // Projects in every status.
  const proj = (key: string, body: Record<string, unknown>) => mk(key, { ...body, labels: { ...(body.labels as object) } })
  await proj('p-deck', { title: 'Refinish the deck', labels: { project: 'home', urgency: 'medium' }, tags: ['outdoors'], due_at: local(2, 18) })
  await proj('p-roadmap', { title: 'Draft Q1 roadmap', labels: { project: 'work', urgency: 'high' }, due_at: local(1, 12) })
  await proj('p-photos', { title: 'Sort holiday photos', labels: { project: 'personal' } })
  await proj('p-taxes', { title: 'Collect tax documents', labels: { project: 'home', urgency: 'high' }, status: 'in_progress' })
  await proj('p-review', { title: 'Write peer reviews', labels: { project: 'work' }, status: 'in_progress' })
  await proj('p-bike', { title: 'Service the bike', labels: { project: 'personal', urgency: 'low' } })
  await proj('p-done', { title: 'Order new desk chair', labels: { project: 'work' } })
  await post(a, `/items/${ids['p-done']}/complete`, {})
  return { ids }
}
