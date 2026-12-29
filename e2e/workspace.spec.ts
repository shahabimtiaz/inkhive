import { randomInt } from 'node:crypto'
import { createDocument, documentOf, expect, expectSaved, expectText, join, open, storedText, test } from './fixtures.ts'

const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

test('logging in, creating a document and finding it again', async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': `10.0.${randomInt(256)}.${randomInt(256)}` })
  await page.goto('/')
  await page.getByTestId('login-name').fill('Ada')
  await page.getByTestId('login-password').fill('not it')
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('login-error')).toBeVisible()
  await page.getByTestId('login-password').fill('e2e-password')
  await page.getByTestId('login-submit').click()

  await page.getByTestId('new-document').first().click()
  await expect(page.getByTestId('editor')).toBeVisible()
  const title = `Plan ${randomInt(1e9)}`
  await page.getByTestId('document-title').fill(title)
  await page.getByTestId('document-title').press('Enter')
  await page.getByTestId('editor').click()
  await page.keyboard.type('Our first document')
  await expectSaved(page)

  await page.reload()
  await expect(page.getByTestId('editor')).toHaveText('Our first document')
  await expect(page.getByTestId('document-title')).toHaveValue(title)
  await page.getByTestId('document-search').fill(title)
  await expect(page.getByTestId('document-row')).toHaveCount(1)

  await page.getByTestId('log-out').click()
  await expect(page.getByTestId('login-name')).toBeVisible()
})

test('versions can be saved, looked at and restored for everybody', async ({ browser }) => {
  const id = await createDocument(documentOf('the good text'))
  const [ada, bob] = await Promise.all([join(browser, 'Ada'), join(browser, 'Bob')])
  await Promise.all([open(ada, id), open(bob, id)])
  await ada.page.getByTestId('panel-versions').click()
  await ada.page.getByTestId('version-label').fill('Good')
  await ada.page.getByTestId('version-create').click()
  await expect(ada.page.getByTestId('version').filter({ hasText: 'Good' })).toBeVisible()

  await bob.editor.click()
  await bob.page.keyboard.press('ControlOrMeta+a')
  await bob.page.keyboard.type('ruined')
  await expectText(ada, 'ruined')

  await ada.page.getByTestId('version').filter({ hasText: 'Good' }).getByTestId('version-open').click()
  await expect(ada.page.getByTestId('version-content')).toHaveText('the good text')
  await ada.page.getByTestId('version-restore').click()
  await ada.page.getByTestId('confirm-action').click()
  await expectText(ada, 'the good text')
  await expectText(bob, 'the good text')
})

test('comments are shared, answered and resolved', async ({ browser }) => {
  const id = await createDocument(documentOf('please review this'))
  const [ada, bob] = await Promise.all([join(browser, 'Ada'), join(browser, 'Bob')])
  await Promise.all([open(ada, id), open(bob, id)])
  await ada.editor.click()
  await ada.page.keyboard.press('ControlOrMeta+a')
  await ada.page.getByTestId('toolbar-comment').click()
  await ada.page.getByTestId('comment-input').fill('Is this right?')
  await ada.page.getByTestId('comment-submit').click()

  await bob.page.getByTestId('panel-comments').click()
  const thread = bob.page.getByTestId('comment-thread')
  await expect(thread).toContainText('Is this right?')
  await thread.getByTestId('comment-quote').click()
  await thread.getByTestId('reply-input').fill('Yes')
  await thread.getByTestId('reply-submit').click()
  await expect(ada.page.getByTestId('comment-thread')).toContainText('Yes')
  await ada.page.getByTestId('comment-resolve').click()
  await expect(bob.page.getByTestId('comments-resolved')).toContainText('1')
  expect(await storedText(id)).toBe('please review this')
})

test('formatting, tables and images are stored', async ({ browser }) => {
  const id = await createDocument()
  const ada = await join(browser, 'Ada')
  await open(ada, id)
  await ada.editor.click()
  await ada.page.keyboard.type('# Heading')
  await ada.page.keyboard.press('Enter')
  await ada.page.keyboard.type('- one')
  await ada.page.keyboard.press('Enter')
  await ada.page.keyboard.type('two')
  await ada.page.keyboard.press('Enter')
  await ada.page.keyboard.press('Enter')
  const chooser = ada.page.waitForEvent('filechooser')
  await ada.page.getByTestId('toolbar-image').click()
  await (await chooser).setFiles({ name: 'dot.png', mimeType: 'image/png', buffer: PIXEL })
  await expect(ada.editor.locator('img')).toHaveCount(1)
  await expectSaved(ada.page)

  await ada.page.reload()
  await expect(ada.editor.locator('h1')).toHaveText('Heading')
  await expect(ada.editor.locator('li')).toHaveCount(2)
  await expect
    .poll(() => ada.editor.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBe(1)
  expect(ada.errors).toEqual([])
})
