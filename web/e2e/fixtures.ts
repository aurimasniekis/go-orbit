import path from 'node:path'
import { test as base, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { CLOCK, startServer, type DemoSeed, type OrbitServer } from './server'

export const DEMO = { username: 'demo', password: 'orbit-demo-password' }

// The server of the spec file running now in this worker (see server.ts).
let current: { key: string; server: OrbitServer } | undefined

/**
 * test gives every spec file (per project) its own fresh demo server through
 * baseURL, freezes the browser clock when the server's is frozen, and fails on
 * any console error so broken pages cannot pass silently.
 */
export const test = base.extend<{ consoleErrors: string[]; allowedConsoleErrors: RegExp[]; demoSeed: DemoSeed; demoOAuth: boolean }, { orbitServers: void }>({
  /** Console errors matching one of these do not fail the test (4xx responses never do). */
  allowedConsoleErrors: [[], { option: true }],
  /** The server's starting data (set per spec file with test.use; specs seed their own by default). */
  demoSeed: ['none', { option: true }],
  /** Start the server with OAuth for MCP apps on (per spec file with test.use). */
  demoOAuth: [false, { option: true }],
  orbitServers: [
    async ({}, use) => {
      await use()
      await current?.server.stop()
      current = undefined
    },
    { scope: 'worker', auto: true },
  ],
  baseURL: async ({ demoSeed, demoOAuth }, use, testInfo) => {
    const key = `${testInfo.project.name}-${path.basename(testInfo.file).replace(/\.spec\.ts$/, '')}`
    if (current?.key !== key) {
      await current?.server.stop()
      current = undefined
      current = { key, server: await startServer(key, demoSeed, demoOAuth) }
    }
    await use(current.server.url)
  },
  page: async ({ page }, use) => {
    if (CLOCK) await page.clock.setFixedTime(new Date(CLOCK))
    await use(page)
  },
  consoleErrors: [
    async ({ page, allowedConsoleErrors }, use) => {
      const errors: string[] = []
      page.on('console', (m) => {
        if (m.type() !== 'error') return
        const t = m.text()
        // 4xx responses are expected (validation errors, permission checks).
        if (/status of 4\d\d/.test(t) || allowedConsoleErrors.some((r) => r.test(t))) return
        errors.push(t)
      })
      page.on('pageerror', (e) => errors.push(e.message))
      await use(errors)
      expect(errors, 'console errors').toEqual([])
    },
    { auto: true },
  ],
})
export { expect }

/** isPhone tells the phone project apart (tab bar instead of sidebar). */
export function isPhone(page: Page) {
  return (page.viewportSize()?.width ?? 1280) < 768
}

/**
 * pressMod presses `mod+<key>` the way the app reads it. Device presets can
 * emulate a platform other than the host's (Desktop Chrome reports Windows),
 * so ControlOrMeta, which follows the host, would send the wrong modifier.
 * Mirrors isApplePlatform in src/lib/platform.ts.
 */
export async function pressMod(page: Page, key: string) {
  const apple = await page.evaluate(() => {
    const p = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform ?? ''
    return /mac|iphone|ipad|ipod/i.test(p) || /Mac OS X|iPhone|iPad/.test(navigator.userAgent)
  })
  await page.keyboard.press(`${apple ? 'Meta' : 'Control'}+${key}`)
}

export async function signIn(page: Page) {
  await page.goto('/sign-in')
  await page.getByLabel('Username').fill(DEMO.username)
  await page.getByLabel('Password').fill(DEMO.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(/\/today$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible()
}

/**
 * expectAccessible runs axe (WCAG 2.2 A/AA rules) on the current page, once
 * toasts have finished fading in. On the
 * phone it also checks that every visible field is at least 16 px, so iOS
 * does not zoom in when one is focused (DESIGN.md "Type").
 */
export async function expectAccessible(page: Page) {
  // A toast that is still fading in has its text at partial opacity; check the settled page.
  await expect
    .poll(() => page.locator('[data-sonner-toast][data-visible="true"]').evaluateAll((els) => els.every((e) => getComputedStyle(e).opacity === '1')), { timeout: 3_000 })
    .toBe(true)
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([])
  if (isPhone(page)) expect(await smallFields(page), 'fields under 16 px on a touch screen').toEqual([])
}

/** smallFields lists visible editable fields whose text is under 16 px. */
export async function smallFields(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = []
    const sel = "input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=hidden]):not([type=file]), textarea, select, [contenteditable='true']"
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      const r = el.getBoundingClientRect()
      if (r.width === 0 || r.height === 0 || getComputedStyle(el).visibility === 'hidden') continue
      const size = parseFloat(getComputedStyle(el).fontSize)
      if (size < 16) out.push(`${el.tagName.toLowerCase()}${el.getAttribute('aria-label') ? `[${el.getAttribute('aria-label')}]` : el.id ? `#${el.id}` : ''} ${size}px`)
    }
    return out
  })
}

/** expectNoPageScroll asserts the page itself never scrolls horizontally. */
export async function expectNoPageScroll(page: Page) {
  const sw = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(sw, 'page-wide horizontal overflow (px)').toBeLessThanOrEqual(0)
}
