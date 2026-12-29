import { api, caretTo, createDocument, documentOf, expect, expectSaved, expectText, holdMessages, join, network, open, storedText, test } from './fixtures.ts'

test('two people write in the same document and see each other', async ({ browser }) => {
  const id = await createDocument(documentOf('shared start'))
  const [ada, bob] = await Promise.all([join(browser, 'Ada'), join(browser, 'Bob')])
  await Promise.all([open(ada, id), open(bob, id)])
  await expect(ada.page.getByTestId('presence-avatar')).toHaveCount(2)

  await caretTo(ada, 'end')
  await ada.page.keyboard.type(' from Ada')
  await expect(bob.editor).toContainText('shared start from Ada')

  // Both at once, in different places.
  await caretTo(bob, 'start')
  await Promise.all([
    ada.page.keyboard.type(' and more', { delay: 20 }),
    bob.page.keyboard.type('Bob says: ', { delay: 20 }),
  ])
  const result = 'Bob says: shared start from Ada and more'
  await expectText(ada, result)
  await expectText(bob, result)
  await expectSaved(ada.page)
  expect(await storedText(id)).toBe(result)

  await bob.page.context().close()
  await expect(ada.page.getByTestId('presence-avatar')).toHaveCount(1)
  expect(ada.errors).toEqual([])
})

for (const when of ['before', 'after'] as const) {
  test(`a change that arrives right ${when} the caret moves does not bring the old selection back`, async ({ browser }) => {
    const id = await createDocument(documentOf('shared start'))
    const [ada, bob] = await Promise.all([join(browser, 'Ada'), join(browser, 'Bob')])
    const incoming = await holdMessages(bob.page)
    await Promise.all([open(ada, id), open(bob, id)])
    await bob.editor.click()
    await bob.page.keyboard.press('ControlOrMeta+a')

    await incoming.hold()
    await caretTo(ada, 'end')
    await ada.page.keyboard.type(' from Ada')
    await expectSaved(ada.page)

    await incoming.release(when, () => getSelection()!.collapseToStart())
    await bob.page.keyboard.type('Bob: ')
    await expectText(bob, 'Bob: shared start from Ada')
    await expectText(ada, 'Bob: shared start from Ada')
  })
}

test('writing offline survives a reload and is sent later', async ({ browser }) => {
  const id = await createDocument(documentOf('before'))
  const ada = await join(browser, 'Ada')
  const connection = await network(ada.page)
  await open(ada, id)

  await connection.goOffline()
  await expect(ada.page.getByTestId('offline-banner')).toBeVisible()
  await caretTo(ada, 'end')
  await ada.page.keyboard.type(' offline')
  // Somebody else changes the document in the meantime.
  await api('PUT', `/documents/${id}/content`, { content: documentOf('from elsewhere'), mode: 'append' })

  await ada.page.reload()
  await expect(ada.editor).toContainText('before offline')
  expect(await storedText(id)).not.toContain('offline')

  connection.goOnline()
  await ada.page.getByTestId('offline-banner').getByRole('button').click()
  await expectSaved(ada.page)
  expect(await storedText(id)).toBe('before offline\nfrom elsewhere')
  await expectText(ada, 'before offlinefrom elsewhere')
})

test('a reader can follow but not write', async ({ browser }) => {
  const id = await createDocument(documentOf('look, do not touch'))
  const reader = await join(browser, 'Rita', { readonlyDocumentNames: ['*'] })
  const writer = await join(browser, 'Ada')
  await Promise.all([open(reader, id), open(writer, id)])
  await expect(reader.page.getByTestId('read-only-badge')).toBeVisible()
  await expect(reader.page.getByTestId('toolbar')).toHaveCount(0)
  await expect(reader.editor).toHaveAttribute('contenteditable', 'false')
  await caretTo(writer, 'end')
  await writer.page.keyboard.type('!')
  await expectText(reader, 'look, do not touch!')
})

test('a deleted document closes for everybody', async ({ browser }) => {
  const id = await createDocument(documentOf('short life'))
  const ada = await join(browser, 'Ada')
  await open(ada, id)
  await api('DELETE', `/documents/${id}`)
  await expect(ada.page.getByTestId('document-deleted')).toBeVisible()
  await ada.page.reload()
  await expect(ada.page.getByTestId('document-not-found')).toBeVisible()
})
