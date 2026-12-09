import type { Locator, Page } from '@playwright/test'
import { expect, expectAccessible, expectNoPageScroll, isPhone, signIn, test } from './fixtures'

/**
 * demo walks the sample data `orbit demo --seed rich` creates (the data a new
 * install and the screenshots show): each seeded view, the Inbox with items
 * from an assistant, Telegram and Pulse, the Pulse rules and event log, and
 * the webhook deliveries. Every screen must render its seeded content, pass
 * axe and never scroll sideways, on the desktop and the phone.
 */
test.use({ demoSeed: 'rich' })
test.setTimeout(120_000)

async function screen(page: Page, path: string, heading: string, content: (page: Page) => Locator[]) {
  await page.goto(path)
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
  for (const l of content(page)) await expect(l.first()).toBeVisible()
  // Rows fade in (animate-fade-in); check contrast once finite animations have finished.
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity))
  await expectAccessible(page)
  await expectNoPageScroll(page)
}

const items = (page: Page) => page.getByRole('main')

test('the rich demo data renders on every seeded screen', async ({ page }) => {
  await signIn(page)

  await screen(page, '/views/groceries', 'Groceries', (p) => [items(p).getByText('Oat milk'), items(p).getByText('Sourdough loaf'), items(p).getByText('Basmati rice')])
  await screen(page, '/views/tokyo-trip', 'Tokyo trip', (p) => [p.getByText('Flight to Tokyo (HND)'), p.getByText('Hotel in Shinjuku')])
  await screen(page, '/views/moodboard', 'Moodboard', (p) => [items(p).getByText('Terracotta stairwell'), items(p).getByRole('button', { name: /^View image/ })])
  await screen(page, '/views/priorities', 'Priorities', (p) => [p.getByText('Pay the electricity bill'), p.getByText('Prepare the quarterly review')])
  await screen(page, '/views/everything', 'Everything', (p) => (isPhone(p) ? [p.getByText('Pay the electricity bill')] : [p.getByRole('table', { name: 'Items' }).getByRole('rowgroup').getByRole('row')]))

  // The Inbox: captures from an assistant (MCP), Telegram and a Pulse rule, each with its source.
  await screen(page, '/inbox', 'Inbox', (p) => [
    items(p).getByText('Book a dental cleaning'),
    items(p).getByText('Pick up the dry cleaning'),
    items(p).getByText('Review: Fix login redirect loop'),
    items(p).getByText('AI via MCP'),
    items(p).getByText('Telegram'),
    items(p).getByText('Pulse'),
  ])
  // A link in the notes shows as a link chip on the row.
  await expect(items(page).locator('[data-link-chip]').filter({ hasText: 'github.com' }).first()).toBeVisible()

  // Pulse: the seeded rules and their event log (matched, skipped, duplicate).
  await screen(page, '/pulse', 'Pulse', (p) => [p.getByText('Review requests'), p.getByText('Shipped'), p.getByText('shop.package.shipped.v1'), p.getByText(/condition is false|Skipped/i)])

  // Webhooks: the bot's delivered and dead deliveries, with item titles and the bot's name.
  await screen(page, '/webhooks', 'Webhooks', (p) => [p.getByText('Turn the hallway lights on at sunset'), p.getByText('Home bot'), p.getByText(/Delivered/), p.getByText(/Dead|Gave up|Failed/)])
})
