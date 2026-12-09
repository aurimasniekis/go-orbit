import { expect, expectAccessible, expectNoPageScroll, signIn, test } from './fixtures'
import { api, post, type Api } from './seed'

/**
 * Settings → Labels & fields: define a choice field, adopt a value found on
 * items, edit the field from the inspector, create a value inline and delete
 * the field. Runs on its own fresh server per project.
 */
test.describe.configure({ mode: 'serial' })

async function get<T>(a: Api, path: string): Promise<T> {
  const r = await a.req.get(`${a.base}/api/v1${path}`)
  expect(r.status()).toBe(200)
  return (await r.json()) as T
}

type Key = { key: string; name: string; type: string; values: { value: string; name: string; color: string }[] }

test('labels and fields: create, adopt a value in use, edit from the inspector, delete', async ({ page }) => {
  await signIn(page)
  const a = await api(page)

  // Empty: the empty state carries the action.
  await page.goto('/settings/labels')
  await expect(page.getByRole('heading', { level: 1, name: 'Labels & fields' })).toBeVisible()
  await expect(page.getByText('No fields yet.')).toBeVisible()
  await expectAccessible(page)
  await expectNoPageScroll(page)

  // Create a choice field with two values; the key follows the name.
  await page.getByRole('button', { name: 'New field' }).click()
  const sheet = page.getByRole('dialog', { name: 'New field' })
  await sheet.getByLabel('Display name').fill('Store')
  await expect(sheet.getByLabel('Key')).toHaveValue('store')
  await sheet.getByRole('combobox', { name: 'Type' }).click()
  await page.getByRole('option', { name: 'Choice' }).click()
  for (const v of ['Rimi', 'Lidl']) {
    await sheet.getByLabel('New choice').fill(v)
    await sheet.getByLabel('New choice').press('Enter')
  }
  await sheet.getByRole('button', { name: /^Colour of Lidl/ }).click()
  await page.getByRole('radio', { name: 'Red' }).click()
  await expect(sheet.getByRole('list', { name: 'Choices' }).getByRole('listitem')).toHaveCount(2)
  await expectAccessible(page)
  await expectNoPageScroll(page)
  await sheet.getByRole('button', { name: 'Create field' }).click()
  await expect(sheet).toBeHidden()
  await expect(page.getByRole('button', { name: /^Store, Choice, 0 items/ })).toBeVisible()
  let store = await get<Key>(a, '/label-keys/store')
  expect(store).toMatchObject({ name: 'Store', type: 'enum' })
  expect(store.values.map((v) => [v.value, v.color])).toEqual([
    ['rimi', 'primary'],
    ['lidl', 'urgent'],
  ])

  // Items use a value the field does not list: the editor offers it.
  const oat = await post<{ id: string }>(a, '/items', { title: 'Oat milk', labels: { store: 'maxima' } })
  await post(a, '/items', { title: 'Rye bread', labels: { store: 'rimi' } })
  await page.reload()
  const row = page.getByRole('button', { name: /^Store, Choice, 2 items/ })
  await expect(row).toContainText('1 value not listed')
  await row.click()
  const edit = page.getByRole('dialog', { name: 'Store' })
  await expect(edit.getByLabel('Key')).toHaveAttribute('readonly', '')
  await edit.getByRole('button', { name: 'Add maxima to values' }).click()
  await expect(edit.getByRole('list', { name: 'Choices' }).getByRole('listitem')).toHaveCount(3)
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(edit).toBeHidden()
  store = await get<Key>(a, '/label-keys/store')
  expect(store.values.map((v) => v.value)).toEqual(['rimi', 'lidl', 'maxima'])

  // The inspector: the field name opens "Edit field…"; the select creates a value inline.
  await page.goto(`/anytime?item=${oat.id}`)
  await expect(page.getByRole('combobox', { name: 'Store' })).toContainText('Maxima')
  await expectAccessible(page)
  await page.getByRole('button', { name: 'Store: field options' }).click()
  await page.getByRole('menuitem', { name: 'Edit field…' }).click()
  await expect(page.getByRole('dialog', { name: 'Store' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Store' })).toBeHidden()
  await page.getByRole('combobox', { name: 'Store' }).click()
  await page.getByRole('option', { name: 'Create value…' }).click()
  await page.getByLabel('New Store value').fill('Iki')
  await page.getByLabel('New Store value').press('Enter')
  await expect(page.getByRole('combobox', { name: 'Store' })).toContainText('Iki')
  await expect.poll(async () => (await get<{ labels: Record<string, string> }>(a, `/items/${oat.id}`)).labels.store).toBe('iki')
  store = await get<Key>(a, '/label-keys/store')
  expect(store.values.at(-1)).toMatchObject({ value: 'iki', name: 'Iki' })

  // Delete: the confirmation says how many items carry it; labels stay on items.
  await page.goto('/settings/labels')
  await page.getByRole('button', { name: /^Store, Choice/ }).click()
  await page.getByRole('dialog', { name: 'Store' }).getByRole('button', { name: 'Delete field' }).click()
  const confirm = page.getByRole('alertdialog', { name: 'Delete the “Store” field?' })
  await expect(confirm).toContainText('2 items you can see carry it.')
  await confirm.getByRole('button', { name: 'Delete field' }).click()
  await expect(page.getByText('No fields yet.')).toBeVisible()
  const after = await a.req.get(`${a.base}/api/v1/label-keys/store`)
  expect(after.status()).toBe(404)
  expect((await get<{ labels: Record<string, string> }>(a, `/items/${oat.id}`)).labels.store).toBe('iki')
})
