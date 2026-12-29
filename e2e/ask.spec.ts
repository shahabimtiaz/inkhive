import type { Page } from '@playwright/test'
import { agree, contradicting, type FakeModels, firstLine, startFakeModels } from '../apps/server/test/fake-models.ts'
import { api, createDocument, documentOf, expect, expectSaved, join, open, storedText, test, tokenFor } from './fixtures.ts'
import { type OwnServer, startOwnServer } from './own-server.ts'

// Questions about the documents. No real AI model is asked: a stand-in says what each test needs.

const QUOTE = 'Refunds arrive within nine working days'

test.use({ baseURL: 'http://localhost:5185' })
test.describe.configure({ mode: 'serial' })

let models: FakeModels
let server: OwnServer

test.beforeAll(async () => {
  models = await startFakeModels()
  server = await startOwnServer(
    { server: 8185, editor: 5185 },
    { ASK_PROVIDER: 'openai', ASK_MODEL: 'stand-in', ASK_BASE_URL: `${models.url}/v1`, ASK_INDEX_DELAY_SECONDS: '1' },
  )
})
test.afterAll(async () => {
  await server?.stop()
  await models?.close()
})
test.beforeEach(() => {
  models.reply = firstLine
  models.compare = agree
})

const indexed = () =>
  expect.poll(async () => (await api('POST', '/ask', { question: 'is everything indexed' })).upToDate, { timeout: 20_000 }).toBe(true)

const handbook = (title: string) =>
  createDocument(
    documentOf(
      ...Array.from({ length: 150 }, (_, index) => `Line ${index} is about something else entirely.`),
      `${QUOTE}. Ask the office if it takes longer.`,
      ...Array.from({ length: 150 }, (_, index) => `Line ${index + 200} is about other things.`),
    ),
    title,
  )

const quoting = (quote: string, text = 'It takes nine working days.'): FakeModels['reply'] => (_question, passages) => ({
  statements: [{ text, quotes: [{ passage: passages.find((passage) => passage.text.includes(quote))?.number ?? 1, quote }] }],
})

async function askFor(page: Page, question: string) {
  if (await page.getByTestId('ask-open').isVisible()) await page.getByTestId('ask-open').click()
  await page.getByTestId('ask-input').fill(question)
  await page.getByTestId('ask-input').press('Enter')
}

/** The marked text, and whether it can be seen without scrolling. */
const marked = (page: Page) =>
  page.evaluate(() => {
    const [range] = [...((CSS.highlights.get('passage') as unknown as Set<Range> | undefined) ?? [])]
    if (!range) return null
    const box = range.getBoundingClientRect()
    const area = document.querySelector('.page')!.getBoundingClientRect()
    return { text: range.toString(), visible: box.height > 0 && box.top >= area.top && box.bottom <= area.bottom }
  })

test('an answer leads to the exact place in the document, and changes nothing there', async ({ browser }) => {
  const id = await handbook('Refund handbook')
  await indexed()
  const before = await storedText(id)
  models.reply = quoting(QUOTE)
  const ada = await join(browser, 'Ada')
  await askFor(ada.page, 'How long do refunds take?')

  await expect(ada.page.getByTestId('ask-answer')).toContainText('It takes nine working days.')
  const source = ada.page.getByTestId('ask-source')
  await expect(source).toHaveCount(1)
  await expect(source).toContainText('Refund handbook')
  await expect(source).toContainText(QUOTE)
  await source.getByTestId('ask-open-source').click()

  await expect(ada.page).toHaveURL(new RegExp(`/d/${id}$`))
  await expect.poll(() => marked(ada.page)).toEqual({ text: QUOTE, visible: true })
  // The answer stays, to look at the next source.
  await expect(source).toBeVisible()
  await expectSaved(ada.page)
  await expect.poll(() => marked(ada.page)).toEqual({ text: QUOTE, visible: true })

  // Again, now that the document is open and scrolled away.
  await ada.page.locator('.page').evaluate((page) => (page.scrollTop = 0))
  expect((await marked(ada.page))?.visible).toBe(false)
  await source.getByTestId('ask-open-source').click()
  await expect.poll(() => marked(ada.page)).toEqual({ text: QUOTE, visible: true })

  // The mark survives what others write, and goes with the next click into the text.
  await api('PUT', `/documents/${id}/content`, { content: documentOf('One more line.'), mode: 'append' })
  await expect(ada.editor).toContainText('One more line.')
  expect((await marked(ada.page))?.text).toBe(QUOTE)
  expect(await storedText(id)).toBe(`${before}\nOne more line.`)
  await ada.editor.getByText(QUOTE).click()
  await expect.poll(() => marked(ada.page)).toBeNull()
  expect(ada.errors).toEqual([])
})

test('somebody who may only read gets to the passage too', async ({ browser }) => {
  await api('POST', '/documents', { id: 'rules', title: 'House rules', content: documentOf('Quiet hours begin at ten.') })
  await indexed()
  const bob = await join(browser, 'Bob', { readonlyDocumentNames: ['rules'] })
  await askFor(bob.page, 'When do quiet hours begin?')
  await bob.page.getByTestId('ask-open-source').click()
  await expect(bob.page.getByTestId('read-only-badge')).toBeVisible()
  await expect.poll(() => marked(bob.page)).toEqual({ text: 'Quiet hours begin at ten', visible: true })
})

test('on a phone the document takes over, and the answer is still there afterwards', async ({ browser }) => {
  const id = await handbook('Pocket handbook')
  await indexed()
  models.reply = quoting(QUOTE)
  const ada = await join(browser, 'Ada')
  await ada.page.setViewportSize({ width: 390, height: 800 })
  await askFor(ada.page, 'pocket refunds')
  for (let visit = 0; visit < 2; visit++) {
    await ada.page.getByTestId('ask-open-source').first().click()
    await expect(ada.page.getByTestId('sidebar')).toHaveCount(0)
    await expect.poll(() => marked(ada.page)).toEqual({ text: QUOTE, visible: true })
    await ada.page.getByTestId('sidebar-toggle').click()
    await expect(ada.page.getByTestId('ask-answer')).toBeVisible()
  }
  await api('DELETE', `/documents/${id}`)
})

test('it says when there is no answer, when it failed, and shows markup as text', async ({ browser }) => {
  await createDocument(documentOf('Lunch is served at noon.'), 'Canteen')
  await indexed()
  const ada = await join(browser, 'Ada')

  models.reply = () => ({ statements: [{ text: 'Dinner is at six.', quotes: [{ passage: 1, quote: 'Dinner is at six' }] }] })
  await askFor(ada.page, 'When is lunch and dinner?')
  await expect(ada.page.getByTestId('ask-not-found')).toBeVisible()
  await expect(ada.page.getByTestId('ask-panel')).not.toContainText('Dinner is at six')

  models.reply = () => ({ status: 500 })
  await askFor(ada.page, 'When is lunch?')
  await expect(ada.page.getByTestId('ask-error')).toContainText('could not answer')
  models.reply = quoting('Lunch is served at noon', '<img src=x onerror="document.title=1"> **At noon**')
  await ada.page.getByTestId('ask-error').getByRole('button').click()
  await expect(ada.page.getByTestId('ask-answer')).toContainText('<img src=x onerror="document.title=1"> **At noon**')
  await expect(ada.page.getByTestId('ask-answer').locator('img')).toHaveCount(0)

  models.reply = async (...args) => ({ ...(await firstLine(...args)), delayMs: 5000 })
  await askFor(ada.page, 'And breakfast at noon?')
  await expect(ada.page.getByTestId('ask-loading')).toBeVisible()
  await ada.page.getByTestId('ask-cancel').click()
  await expect(ada.page.getByTestId('ask-loading')).toHaveCount(0)
  await expect(ada.page.getByTestId('ask-submit')).toBeEnabled()
  expect(ada.errors).toEqual([])
})

test('a passage that was rewritten since is not pretended to be there', async ({ browser }) => {
  const id = await createDocument(documentOf('The gate code is 4711.'), 'Gate')
  await indexed()
  const ada = await join(browser, 'Ada')
  await askFor(ada.page, 'What is the gate code?')
  await expect(ada.page.getByTestId('ask-source')).toContainText('The gate code is 4711')
  await api('PUT', `/documents/${id}/content`, { content: documentOf('The gate has a key now.') })
  await ada.page.getByTestId('ask-open-source').click()
  await expect(ada.page.getByTestId('toast')).toContainText('can’t be found')
  await expect(ada.editor).toHaveText('The gate has a key now.')
  expect(await marked(ada.page)).toBeNull()
})

test('an answer is gone for the next person on the same device', async ({ browser }) => {
  await createDocument(documentOf('The surprise party is on Friday.'), 'Secret')
  await indexed()
  const ada = await join(browser, 'Ada')
  await askFor(ada.page, 'When is the surprise party?')
  await expect(ada.page.getByTestId('ask-answer')).toBeVisible()
  await ada.page.getByTestId('log-out').click()
  await expect(ada.page.getByTestId('ask-panel')).toHaveCount(0)
  await ada.page.goto(`/#token=${await tokenFor('Bob', { allowedDocumentNames: ['nothing'] })}`)
  await ada.page.getByTestId('ask-open').click()
  await expect(ada.page.getByTestId('ask-input')).toHaveValue('')
  await expect(ada.page.getByTestId('ask-answer')).toHaveCount(0)
})

test('contradictions show both sides, and each side leads to its place', async ({ browser }) => {
  const [two, four] = ['The canteen closes at two.', 'The canteen closes at four.']
  await api('POST', '/documents', { id: 'canteen-a', title: 'Guide A', content: documentOf('Welcome.', two) })
  await api('POST', '/documents', { id: 'canteen-b', title: 'Guide B', content: documentOf('Hello.', four) })
  await indexed()
  models.compare = contradicting(two, four, '<b>Two</b> or four?')
  // Other documents of this file stay out of it.
  const ada = await join(browser, 'Ada', { allowedDocumentNames: ['canteen-*'] })
  await ada.page.getByTestId('ask-open').click()
  await ada.page.getByTestId('contradictions-open').click()

  await expect(ada.page.getByTestId('contradictions-summary')).toHaveText('1 possible contradiction in 1 pair of related passages.')
  const card = ada.page.getByTestId('contradiction')
  await expect(card).toContainText('<b>Two</b> or four?')
  const sides = card.getByTestId('contradiction-side')
  await expect(sides).toHaveCount(2)
  const [left, right] = [await sides.nth(0).boundingBox(), await sides.nth(1).boundingBox()]
  expect(left!.y).toBe(right!.y)
  expect(left!.x + left!.width).toBeLessThanOrEqual(right!.x)

  for (const [title, id, quote] of [['Guide A', 'canteen-a', two], ['Guide B', 'canteen-b', four]] as const) {
    await sides.filter({ hasText: title }).getByTestId('ask-open-source').click()
    await expect(ada.page).toHaveURL(new RegExp(`/d/${id}$`))
    await expect.poll(() => marked(ada.page)).toEqual({ text: quote.slice(0, -1), visible: true })
  }

  // After a correction nothing is left to complain about.
  await api('PUT', '/documents/canteen-b/content', { content: documentOf('Hello.', two) })
  await indexed()
  await ada.page.getByTestId('contradictions-again').click()
  await expect(ada.page.getByTestId('contradictions-summary')).toContainText('No contradictions found')
  await expect(card).toHaveCount(0)
  await ada.page.getByTestId('contradictions-close').click()
  await expect(ada.page.getByTestId('ask-input')).toBeVisible()
  expect(ada.errors).toEqual([])
})

test('looking for contradictions can be stopped, fail and go on', async ({ browser }) => {
  await Promise.all(
    [1, 2, 3].map((number) =>
      api('POST', '/documents', { id: `door-${number}`, title: `Door ${number}`, content: documentOf(`The door code is ${number}${number}${number}.`) }),
    ),
  )
  await indexed()
  const bob = await join(browser, 'Bob', { readonlyDocumentNames: ['door-*'] })
  models.compare = () => ({ delayMs: 5000 })
  await bob.page.getByTestId('ask-open').click()
  await bob.page.getByTestId('contradictions-open').click()
  await expect(bob.page.getByTestId('contradictions-progress')).toContainText('Compared 0 of 3 pairs')
  await bob.page.getByTestId('contradictions-cancel').click()
  await expect(bob.page.getByTestId('contradictions-stopped')).toContainText('Stopped after 0 of 3')

  models.compare = () => ({ status: 500 })
  await bob.page.getByTestId('contradictions-stopped').getByRole('button').click()
  await expect(bob.page.getByTestId('contradictions-error')).toContainText('could not answer')
  models.compare = contradicting('The door code is 111.', 'The door code is 222.', 'Two codes.')
  await bob.page.getByTestId('contradictions-error').getByRole('button').click()
  await expect(bob.page.getByTestId('contradictions-summary')).toHaveText('1 possible contradiction in 3 pairs of related passages.')

  await bob.page.setViewportSize({ width: 390, height: 800 })
  const sides = bob.page.getByTestId('contradiction-side')
  expect((await sides.nth(1).boundingBox())!.y).toBeGreaterThan((await sides.nth(0).boundingBox())!.y)
  await bob.page.getByTestId('log-out').click()
  await bob.page.goto(`/#token=${await tokenFor('Eve', { allowedDocumentNames: ['nothing'] })}`)
  await bob.page.getByTestId('ask-open').click()
  await expect(bob.page.getByTestId('contradictions-panel')).toHaveCount(0)
  expect(bob.errors).toEqual([])
})

test('opening a document the usual way marks nothing', async ({ browser }) => {
  const id = await createDocument(documentOf('Nothing special.'))
  const ada = await join(browser, 'Ada')
  await open(ada, id)
  expect(await marked(ada.page)).toBeNull()
})
