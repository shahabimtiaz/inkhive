import { DatabaseSync } from 'node:sqlite'
import { caretTo, createDocument, documentOf, expect, expectSaved, expectText, join, open, storedText, test } from './fixtures.ts'
import { type OwnServer, startOwnServer } from './own-server.ts'

// What people see while the database is in trouble. These tests break it on purpose, so they use a
// server of their own.

let server: OwnServer
let database: DatabaseSync

test.use({ baseURL: 'http://localhost:5184' })
test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  server = await startOwnServer({ server: 8184, editor: 5184 })
  database = new DatabaseSync(`${server.dataDir}/inkhive.db`)
  database.exec('PRAGMA busy_timeout = 5000')
})

test.afterAll(async () => {
  database?.close()
  await server?.stop()
})

const refuseSaves = () =>
  database.exec("CREATE TRIGGER refuse BEFORE INSERT ON updates BEGIN SELECT RAISE(ABORT, 'disk full'); END")
const allowSaves = () => database.exec('DROP TRIGGER IF EXISTS refuse')
const hideDocuments = () => database.exec('ALTER TABLE documents RENAME TO documents_gone')
const restoreDocuments = () => database.exec('ALTER TABLE documents_gone RENAME TO documents')

test('people are told when saving is delayed, and nothing they write is lost', async ({ browser }) => {
  const id = await createDocument(documentOf('before'))
  const [ada, bob] = await Promise.all([join(browser, 'Ada'), join(browser, 'Bob')])
  await Promise.all([open(ada, id), open(bob, id)])
  const status = ada.page.getByTestId('save-status')

  refuseSaves()
  await caretTo(ada, 'end')
  await ada.page.keyboard.type(' and after')
  await expect(status).toHaveAttribute('data-status', 'delayed')
  await expectText(bob, 'before and after')

  allowSaves()
  await expect(status).toHaveAttribute('data-status', 'saved', { timeout: 15_000 })
  expect(await storedText(id)).toBe('before and after')

  // The same again, but everybody leaves while the edit exists only in the memory of the server.
  refuseSaves()
  await ada.page.keyboard.type(' the end')
  await expect(status).toHaveAttribute('data-status', 'delayed')
  await Promise.all([ada.page.context().close(), bob.page.context().close()])
  allowSaves()
  await expect.poll(() => storedText(id), { timeout: 15_000 }).toBe('before and after the end')
})

test('a database that is down never shows a blank document', async ({ browser }) => {
  const id = await createDocument(documentOf('precious'))
  const ada = await join(browser, 'Ada')
  hideDocuments()
  await ada.page.goto(`/d/${id}`)
  await expect(ada.page.getByTestId('document-error')).toBeVisible()
  await expect(ada.editor).toHaveCount(0)

  restoreDocuments()
  await ada.page.getByTestId('document-retry').click()
  await expectText(ada, 'precious')
  await expectSaved(ada.page)
})

test('a database that goes down while a document opens does not look like missing access', async ({ browser }) => {
  const id = await createDocument(documentOf('precious'))
  const ada = await join(browser, 'Ada')
  // The content still arrives, but when the live connection is made the database is gone.
  let down = false
  await ada.page.route(`**/api/documents/${id}/state`, async (route) => {
    const response = await route.fetch()
    if (!down) hideDocuments()
    down = true
    await route.fulfill({ response })
  })
  const refused = ada.page.waitForEvent('websocket').then((socket) => socket.waitForEvent('close'))
  await ada.page.goto(`/d/${id}`)
  await expectText(ada, 'precious')
  await refused
  await expect(ada.page.getByTestId('save-status')).toHaveAttribute('data-status', /connecting|offline/)
  await expect(ada.editor).toHaveAttribute('contenteditable', 'true')
  await caretTo(ada, 'end')
  await ada.page.keyboard.type(' words')

  restoreDocuments()
  await expect(ada.page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved', { timeout: 30_000 })
  await expectText(ada, 'precious words')
  await expect.poll(() => storedText(id)).toBe('precious words')
})
