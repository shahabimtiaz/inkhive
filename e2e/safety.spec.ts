import { clickInto, createDocument, documentOf, expect, expectSaved, join, open, storedText, test } from './fixtures.ts'

// The reason this project exists: a document that could not be loaded must never look empty,
// because the next keystroke would replace it for everybody.

for (const [problem, fulfill] of [
  ['fails', { status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"Something went wrong"}}' }],
  ['answers with nothing', { status: 200, contentType: 'application/octet-stream', body: Buffer.alloc(0) }],
  ['answers with a part', { status: 200, contentType: 'application/octet-stream', body: Buffer.from([0, 0, 3, 200, 1, 2, 3]) }],
] as const) {
  test(`a server that ${problem} never leads to a blank document`, async ({ browser }) => {
    const id = await createDocument(documentOf('precious'))
    const ada = await join(browser, 'Ada')
    const state = `**/api/documents/${id}/state`
    await ada.page.route(state, (route) => route.fulfill({ ...fulfill }))
    await ada.page.goto(`/d/${id}`)
    await expect(ada.page.getByTestId('document-error')).toBeVisible()
    await expect(ada.editor).toHaveCount(0)
    await ada.page.keyboard.type('oops')

    await ada.page.unroute(state)
    await ada.page.getByTestId('document-retry').click()
    await expect(ada.editor).toHaveText('precious')
    expect(await storedText(id)).toBe('precious')
  })
}

test('content this editor does not know is left alone', async ({ browser }) => {
  const content = {
    type: 'doc',
    content: [...documentOf('known').content, { type: 'spaceship', attrs: { crew: 3 }, content: documentOf('inside').content }],
  }
  const id = await createDocument(content)
  const ada = await join(browser, 'Ada')
  await ada.page.goto(`/d/${id}`)
  await expect(ada.page.getByTestId('document-unsupported')).toContainText('spaceship')
  await expect(ada.editor).toHaveCount(0)
  expect(await storedText(id)).toContain('inside')
})

test('a long document opens complete and stays usable', async ({ browser }) => {
  const lines = Array.from({ length: 3000 }, (_, i) => `Line ${i} with enough words to look like a real report.`)
  const id = await createDocument(documentOf(...lines))
  const ada = await join(browser, 'Ada')
  await open(ada, id)
  await expect(ada.editor.locator('p')).toHaveCount(3000)
  await clickInto(ada, ada.editor.locator('p').first())
  await ada.page.keyboard.press('Home')
  await ada.page.keyboard.type('Start. ')
  await expectSaved(ada.page)
  const stored = (await storedText(id)).split('\n')
  expect(stored).toHaveLength(3000)
  expect(stored[0]).toBe(`Start. ${lines[0]}`)
})
