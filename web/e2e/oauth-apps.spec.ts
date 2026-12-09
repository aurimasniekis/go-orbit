import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { expect, expectAccessible, expectNoPageScroll, isPhone, signIn, test } from './fixtures'

// The server runs with OAuth for MCP apps on (orbit demo --oauth).
test.use({ demoOAuth: true })

// Screenshots are written only when ORBIT_SCREENSHOTS_DIR is set.
const SHOTS = process.env.ORBIT_SCREENSHOTS_DIR
async function shot(page: Page, name: string, fullPage = false) {
  if (!SHOTS) return
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: path.join(SHOTS, `${isPhone(page) ? 'phone' : 'desktop'}-${name}.png`), fullPage })
}

const REDIRECT = 'https://app.example.com/callback'

/** register adds a dynamic client the way an app would (no sign-in). */
async function register(page: Page, name: string) {
  const res = await page.request.post('/oauth/register', { data: { client_name: name, redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' } })
  expect(res.status()).toBe(201)
  return (await res.json()).client_id as string
}

/**
 * connectApp runs authorize, approval and the code exchange for a client and
 * returns its access token. The consent page itself is covered elsewhere; the
 * approval goes through the same API the page calls, with the browser binding
 * cookie the authorize redirect set.
 */
async function connectApp(page: Page, clientId: string, scope = 'items.read items.write') {
  const verifier = randomBytes(32).toString('base64url')
  const challenge = createHash('sha256').update(verifier).digest('base64url')
  const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 's1', scope })
  const auth = await page.request.get(`/oauth/authorize?${q}`, { maxRedirects: 0 })
  expect(auth.status()).toBe(302)
  const id = new URL(auth.headers().location ?? '', 'http://x').searchParams.get('request') ?? ''
  expect(id).not.toBe('')
  const redirectTo = await page.evaluate(
    async ({ id, scopes }) => {
      const s = await (await fetch('/api/v1/session')).json()
      const res = await fetch(`/api/v1/oauth/requests/${id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf_token ?? '' },
        body: JSON.stringify({ scopes }),
      })
      return (await res.json()).redirect_to as string
    },
    { id, scopes: scope.split(' ') },
  )
  const code = new URL(redirectTo).searchParams.get('code') ?? ''
  expect(code).not.toBe('')
  const tok = await page.request.post('/oauth/token', { form: { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, code_verifier: verifier, client_id: clientId } })
  expect(tok.status()).toBe(200)
  return (await tok.json()).access_token as string
}

async function mcpStatus(page: Page, token: string) {
  const res = await page.request.post('/api/v1/mcp', {
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
  })
  return res.status()
}

test('connected apps: see a connection, disconnect it, the app is locked out', async ({ page }) => {
  const phone = isPhone(page)
  const name = `Chat app ${phone ? 'phone' : 'desktop'}`
  await signIn(page)
  const clientId = await register(page, name)
  const token = await connectApp(page, clientId)
  expect(await mcpStatus(page, token)).toBe(200)

  await page.goto('/settings/apps')
  await expect(page.getByRole('heading', { level: 1, name: 'Connected apps' })).toBeVisible()
  const row = page.getByRole('list', { name: 'Connected apps' }).getByRole('listitem').filter({ hasText: name })
  await expect(row).toBeVisible()
  await expect(row.getByText('Unverified')).toBeVisible()
  await expect(row.getByRole('list', { name: `Permissions of ${name}` })).toContainText('items.write')
  await expect(row).toContainText('Last used')
  await shot(page, 'settings-apps')
  await expectNoPageScroll(page)
  await expectAccessible(page)

  await row.getByRole('button', { name: `Disconnect ${name}` }).click()
  const confirm = page.getByRole('alertdialog')
  await expect(confirm).toContainText(`Disconnect “${name}”?`)
  await confirm.getByRole('button', { name: 'Disconnect' }).click()
  await expect(row).toHaveCount(0)
  await expect(page.getByText('No apps connected.')).toBeVisible()
  expect(await mcpStatus(page, token)).toBe(401)
})

test('the MCP screen shows OAuth status and the URL to give an app', async ({ page }) => {
  await signIn(page)
  await page.goto('/mcp')
  const card = page.getByRole('region', { name: 'Connect ChatGPT and other apps' })
  await expect(card.getByText('OAuth on')).toBeVisible()
  await expect(card.getByLabel('MCP server URL for the app')).toHaveText(`${new URL(page.url()).origin}/api/v1/mcp`)
  await expect(card).toContainText('Other apps may register themselves')
  await expect(card.getByRole('link', { name: /^Connected apps/ })).toBeVisible()
  await shot(page, 'mcp-oauth')
  await expectNoPageScroll(page)
  await expectAccessible(page)
  await card.getByRole('link', { name: /^Connected apps/ }).click()
  await expect(page).toHaveURL(/\/settings\/apps$/)
})

test('OAuth clients: add public and confidential clients, rotate a secret, delete, clear unused', async ({ page }) => {
  const phone = isPhone(page)
  const suffix = phone ? 'phone' : 'desktop'
  await signIn(page)
  await page.goto('/settings/oauth-clients')
  await expect(page.getByRole('heading', { level: 1, name: 'OAuth clients' })).toBeVisible()
  await expect(page.getByText('No clients added.')).toBeVisible()

  // A public client has no secret.
  await page.getByRole('button', { name: 'Add client' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add an OAuth client' })
  await dialog.getByLabel('Name').fill(`Public ${suffix}`)
  await dialog.getByLabel('Redirect URIs').fill(`${REDIRECT}\nhttp://127.0.0.1:8123/cb`)
  await shot(page, 'oauth-clients-add')
  await expectAccessible(page)
  await dialog.getByRole('button', { name: 'Add client' }).click()
  const done = page.getByRole('dialog', { name: 'Client created' })
  await expect(done).toBeVisible()
  await expect(done.getByLabel('Client ID', { exact: true })).toHaveText(/^ocl_/)
  await expect(done.getByLabel('Client secret', { exact: true })).toHaveCount(0)
  await done.getByRole('button', { name: 'Done' }).click()

  // A confidential client shows its secret once, with a copy button.
  await page.getByRole('button', { name: 'Add client' }).click()
  await dialog.getByLabel('Name').fill(`Secret ${suffix}`)
  await dialog.getByLabel('Redirect URIs').fill(REDIRECT)
  await dialog.getByLabel('Authentication').selectOption('client_secret_basic')
  await dialog.getByRole('button', { name: 'Add client' }).click()
  const secretDialog = page.getByRole('dialog', { name: 'Copy the client secret' })
  await expect(secretDialog.getByLabel('Client secret', { exact: true })).toHaveText(/^orb_cs_/)
  await expect(secretDialog.getByRole('button', { name: 'Copy client secret' })).toBeVisible()
  await shot(page, 'oauth-clients-secret')
  await expectAccessible(page)
  const first = (await secretDialog.getByLabel('Client secret', { exact: true }).textContent()) ?? ''
  await secretDialog.getByRole('button', { name: 'Done' }).click()
  await expect(secretDialog).toBeHidden()

  const list = page.getByRole('list', { name: 'Clients added by an administrator' })
  const row = list.getByRole('listitem').filter({ hasText: `Secret ${suffix}` })
  await expect(row).toContainText('Verified')
  await expect(row).toContainText(`Secret ••••${first.slice(-4)}`)
  await expect(list.getByRole('listitem').filter({ hasText: `Public ${suffix}` })).toContainText('Public client (PKCE)')
  await expect(list.getByRole('listitem').filter({ hasText: `Public ${suffix}` }).getByRole('button', { name: /Rotate secret/ })).toHaveCount(0)
  await expectNoPageScroll(page)

  // Rotate: a new secret is shown once; the old one is gone.
  await row.getByRole('button', { name: `Rotate secret of Secret ${suffix}` }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Rotate secret' }).click()
  const rotated = page.getByRole('dialog', { name: 'Copy the new client secret' })
  const second = (await rotated.getByLabel('Client secret', { exact: true }).textContent()) ?? ''
  expect(second).toMatch(/^orb_cs_/)
  expect(second).not.toBe(first)
  await rotated.getByRole('button', { name: 'Done' }).click()
  await expect(row).toContainText(`Secret ••••${second.slice(-4)}`)

  // Apps that registered themselves: unused ones are cleared in one go; a connected one stays.
  const keep = await register(page, `Kept ${suffix}`)
  await register(page, `Idle one ${suffix}`)
  await register(page, `Idle two ${suffix}`)
  await connectApp(page, keep, 'items.read')
  await page.reload()
  const others = page.getByRole('list', { name: 'Clients registered by apps' })
  await expect(others.getByRole('listitem').filter({ hasText: `Kept ${suffix}` })).toContainText('Connected')
  await expect(others.getByRole('listitem').filter({ hasText: `Idle one ${suffix}` })).toContainText('Unused')
  await shot(page, 'oauth-clients')
  await expectAccessible(page)
  await page.getByRole('button', { name: /^Delete unused \(\d+\)$/ }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete unused' }).click()
  await expect(others.getByRole('listitem').filter({ hasText: 'Idle' })).toHaveCount(0)
  await expect(others.getByRole('listitem').filter({ hasText: `Kept ${suffix}` })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Delete unused/ })).toBeDisabled()

  // Deleting a client removes its connections.
  await others.getByRole('button', { name: `Delete client Kept ${suffix}` }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete client' }).click()
  await expect(others).toHaveCount(0)
  await row.getByRole('button', { name: `Delete client Secret ${suffix}` }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete client' }).click()
  await expect(row).toHaveCount(0)
})
