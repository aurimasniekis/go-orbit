import { DEMO, expect, expectAccessible, expectNoPageScroll, isPhone, pressMod, signIn, test } from './fixtures'

test('signed-out visitors land on an accessible sign-in page that rejects wrong passwords', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/sign-in/)
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in to Orbit' })).toBeVisible()
  await expectAccessible(page)
  await expectNoPageScroll(page)
  await page.getByLabel('Username').fill(DEMO.username)
  await page.getByLabel('Password').fill('not the password')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page).toHaveURL(/\/sign-in/)
})

test('sign-in validates on submit and works with autofilled fields that sent no input events', async ({ page }) => {
  await page.goto('/sign-in')
  const submit = page.getByRole('button', { name: 'Sign in', exact: true })
  await expect(submit).toBeEnabled()
  await submit.click()
  await expect(page.getByText('Enter your username')).toBeVisible()
  await expect(page.getByText('Enter your password')).toBeVisible()
  // Autofill can fill fields without React hearing about it: set the DOM values directly.
  await page.evaluate(({ u, p }) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    set.call(document.querySelector('input[name=username]'), u)
    set.call(document.querySelector('input[name=password]'), p)
  }, { u: DEMO.username, p: DEMO.password })
  await submit.click()
  await expect(page).toHaveURL(/\/today$/)
})

test('sign in, see the shell, and navigate', async ({ page }) => {
  await signIn(page)
  await expectAccessible(page)
  await expectNoPageScroll(page)
  // The status-bar fill (iOS 26+ installed app) is fixed, opaque and zero-height where there is no inset.
  const fill = await page.locator('#status-fill').evaluate((el) => {
    const s = getComputedStyle(el)
    return { position: s.position, bg: s.backgroundColor, filter: s.backdropFilter, height: el.getBoundingClientRect().height }
  })
  expect(fill.position).toBe('fixed')
  expect(fill.bg).not.toBe('rgba(0, 0, 0, 0)')
  expect(fill.filter).toBe('none')
  expect(fill.height).toBe(0)

  if (isPhone(page)) {
    const tabs = page.getByRole('navigation', { name: 'Primary' })
    await tabs.getByRole('link', { name: /^Inbox/ }).click()
    await expect(page).toHaveURL(/\/inbox$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Inbox' })).toBeVisible()

    await tabs.getByRole('link', { name: 'Views' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Views' })).toBeVisible()
    await page.getByRole('link', { name: /Upcoming/ }).click()
    await expect(page).toHaveURL(/\/upcoming$/)

    await page.getByRole('button', { name: 'Capture anything…' }).click()
    await expect(page.getByRole('dialog', { name: 'New item' })).toBeVisible()
    await page.getByRole('button', { name: 'Close' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await tabs.getByRole('link', { name: 'More' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'More' })).toBeVisible()
    await page.getByRole('link', { name: /Security/ }).click()
    await expect(page).toHaveURL(/\/settings\/security/)
    await expect(page.getByRole('heading', { level: 1, name: 'Security' })).toBeVisible()
    await expectNoPageScroll(page)
    await page.getByRole('link', { name: 'Settings' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
  } else {
    const sidebar = page.getByRole('navigation', { name: 'Primary' })
    await sidebar.getByRole('link', { name: 'Inbox' }).click()
    await expect(page).toHaveURL(/\/inbox$/)
    await expect(page.getByRole('heading', { level: 1, name: 'Inbox' })).toBeVisible()

    // Keyboard sequence shortcut.
    await page.keyboard.press('g')
    await page.keyboard.press('u')
    await expect(page).toHaveURL(/\/upcoming$/)

    // Command palette: open, search, run.
    await pressMod(page, 'k')
    const palette = page.getByRole('dialog', { name: 'Command palette' })
    await expect(palette).toBeVisible()
    await page.keyboard.type('security')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/settings\/security/)
    await expect(page.getByRole('heading', { level: 1, name: 'Security' })).toBeVisible()
    await expect(page.getByRole('list', { name: 'Session list' })).toContainText('This session')
    await expectAccessible(page)

    // Escape closes only the topmost overlay.
    await page.keyboard.press('c')
    await expect(page.getByRole('dialog', { name: 'New item' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    await page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'API tokens' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'API tokens' })).toBeVisible()
  }
})

test('create and revoke an API token', async ({ page }) => {
  await signIn(page)
  await page.goto('/settings/tokens')
  await expect(page.getByRole('heading', { level: 1, name: 'API tokens' })).toBeVisible()
  await page.getByRole('button', { name: 'Create token' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Create API token' })
  await dialog.getByLabel('Name').fill('e2e')
  await dialog.getByRole('button', { name: 'Create token' }).click()
  await expect(page.getByLabel('New API token')).toContainText('orb_')
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByRole('list', { name: 'API tokens' })).toContainText('e2e')
  await page.getByRole('button', { name: 'Revoke token e2e' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Revoke token' }).click()
  await expect(page.getByRole('button', { name: 'Revoke token e2e' })).toHaveCount(0)
})
