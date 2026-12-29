import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { describe, test, type TestContext } from 'node:test'
import pg from 'pg'
import * as Y from 'yjs'
import type { Answer } from '../src/ask/ask.ts'
import type { AskConfig, Config } from '../src/config.ts'
import { replaceContent } from '../src/content/prosemirror.ts'
import { openStorage } from '../src/storage/storage.ts'
import { type FakeModels, firstLine, startFakeModels } from './fake-models.ts'
import { doc, startServer, tempDir, type TestServer, token, until, wornDocument } from './helpers.ts'

const databaseUrl = process.env.TEST_DATABASE_URL

/** A database of its own, because the index covers every document in it. */
async function temporaryDatabase(t: TestContext): Promise<string> {
  const name = `ask_${randomUUID().replaceAll('-', '')}`
  const run = async (sql: string) => {
    const client = new pg.Client({ connectionString: databaseUrl })
    await client.connect()
    await client.query(sql).finally(() => client.end())
  }
  await run(`CREATE DATABASE ${name}`)
  t.after(() => run(`DROP DATABASE ${name} WITH (FORCE)`))
  const url = new URL(databaseUrl!)
  url.pathname = `/${name}`
  return url.href
}

const databases: Record<string, (t: TestContext) => Promise<Partial<Config>>> = {
  sqlite: async () => ({}),
  ...(databaseUrl && { postgres: async (t: TestContext) => ({ databaseUrl: await temporaryDatabase(t) }) }),
}

interface Setup extends TestServer {
  models: FakeModels
  ask(question: string, credential?: string): Promise<{ status: number; body: Answer & { error?: { code: string; message: string } } }>
  /** Waits until everything written so far can be found. */
  indexed(): Promise<void>
}

function stateOf(text: string): Uint8Array {
  const document = new Y.Doc()
  replaceContent(document, doc(text).content)
  return Y.encodeStateAsUpdate(document)
}

const KEY = 'secret-provider-key'

function askConfig(url: string, overrides: Partial<AskConfig> = {}): AskConfig {
  return {
    answers: { provider: 'openai', model: 'answer-model', baseUrl: `${url}/v1`, apiKey: KEY },
    embeddings: { model: 'embedding-model', baseUrl: `${url}/v1`, apiKey: KEY, documentPrefix: '', queryPrefix: '' },
    indexDelayMs: 50,
    ...overrides,
  }
}

for (const [name, database] of Object.entries(databases)) {
  describe(name, { concurrency: 4 }, () => {
    const askTest = (title: string, run: (setup: Setup, t: TestContext) => Promise<void>, overrides: Partial<AskConfig> = {}) =>
      test(title, async (t) => {
        // Registered first and therefore closed last, after the server that uses it.
        const models = await startFakeModels()
        const options = await database(t)
        const server = await startServer(t, { ...options, ask: askConfig(models.url, overrides) })
        t.after(() => models.close())
        const ask: Setup['ask'] = (question, credential) => server.api('POST', '/api/ask', { question }, credential)
        const indexed = () =>
          until(async () => {
            const reply = models.reply
            models.reply = firstLine
            const { body } = await ask('is everything indexed').finally(() => (models.reply = reply))
            return body.upToDate
          }, 'the index is up to date')
        await run({ ...server, models, ask, indexed }, t)
      })

    askTest('answers with the exact words of a document, found by meaning', async ({ createDocument, ask, indexed, models }) => {
      const id = await createDocument({ title: 'Handbook', content: doc('Everybody has 28 days of annual leave.') })
      await createDocument({ title: 'Garage', content: doc('The company vehicle is parked behind the house.') })
      await indexed()
      // Shares no word with the document.
      const { status, body } = await ask('How long can my vacation be?')
      assert.equal(status, 200)
      assert.deepEqual(body, {
        statements: [{ text: 'According to Handbook.', sources: [1] }],
        sources: [{ number: 1, documentId: id, title: 'Handbook', section: '', quote: 'Everybody has 28 days of annual leave' }],
        upToDate: true,
      })
      const request = models.requests.at(-1)!
      assert.equal(request.headers.authorization, `Bearer ${KEY}`)
      assert.equal(request.body.model, 'answer-model')
    })

    askTest('shows no statement whose quote is not in the document', async ({ createDocument, ask, indexed, models }) => {
      await createDocument({ title: 'Prices', content: doc('A ticket costs “12 euros” –\nfor children 6.', 'Dogs are free.') })
      await indexed()
      models.reply = () => ({
        statements: [
          { text: 'Tickets cost 12.', quotes: [{ passage: 1, quote: 'a ticket costs "12 euros" - for children 6' }] },
          { text: 'Cats are free.', quotes: [{ passage: 1, quote: 'Cats are free.' }] },
          { text: 'Trust me.', quotes: [] },
          { text: 'From nowhere.', quotes: [{ passage: 99, quote: 'Dogs are free.' }] },
          { text: 'Dogs too.', quotes: [{ passage: 1, quote: 'Birds are free' }, { passage: 1, quote: 'dogs are free' }] },
        ],
      })
      const { body } = await ask('What does a ticket cost?')
      assert.deepEqual(body.statements, [
        { text: 'Tickets cost 12.', sources: [1] },
        { text: 'Dogs too.', sources: [2] },
      ])
      assert.deepEqual(body.sources.map((source) => source.quote), ['A ticket costs “12 euros” –\nfor children 6', 'Dogs are free'])
    })

    askTest('uses only documents the person may open', async ({ api, ask, indexed, models }) => {
      await api('POST', '/api/documents', { id: 'team-a', title: 'Ours', content: doc('Our laptop code is 1111.') })
      await api('POST', '/api/documents', { id: 'TEAM-B', title: 'Theirs', content: doc('The laptop code is 2222.') })
      await api('POST', '/api/documents', { id: 'boss', title: 'Boss', content: doc('The laptop code is 3333.') })
      await indexed()
      const documentsFor = async (claims: Record<string, unknown>) => {
        models.requests.length = 0
        const { status } = await ask('laptop code', await token(claims))
        assert.equal(status, 200)
        const prompt: string = models.requests.find((request) => request.path.endsWith('completions'))?.body.messages[1].content ?? ''
        return ['1111', '2222', '3333'].filter((code) => prompt.includes(code))
      }
      assert.deepEqual(await documentsFor({ allowedDocumentNames: ['team-*'] }), ['1111'])
      assert.deepEqual(await documentsFor({ readonlyDocumentNames: ['TEAM-B'] }), ['2222'])
      assert.deepEqual(await documentsFor({ allowedDocumentNames: ['team-*'], readonlyDocumentNames: ['boss'] }), ['1111', '3333'])
      assert.deepEqual(await documentsFor({ allowedDocumentNames: ['*'] }), ['1111', '2222', '3333'])
      assert.deepEqual(await documentsFor({}), [])
    })

    askTest('follows edits, new titles and deletions, and embeds only what changed', async (server) => {
      const { api, createDocument, connect, ask, indexed, models } = server
      const long = Array.from({ length: 40 }, (_, index) => `Paragraph ${index} says that ${'word '.repeat(30)}ends.`)
      const id = await createDocument({ title: 'Guide', content: doc(...long) })
      await indexed()
      const before = models.embedded().filter((text) => text.startsWith('Guide')).length
      assert.ok(before > 3)

      const client = connect(id, await token())
      await client.synced()
      client.addParagraph('The refund takes nine days.')
      await until(async () => (await ask('refund')).body.sources[0]?.quote.includes('nine days'), 'the edit is found')
      const embeddedAgain = models.embedded().filter((text) => text.startsWith('Guide')).length - before
      assert.ok(embeddedAgain <= 2, `${embeddedAgain} passages were embedded again`)

      await api('PATCH', `/api/documents/${id}`, { title: 'Handbook' })
      await until(() => models.embedded().some((text) => text.startsWith('Handbook')), 'the new title is indexed')
      assert.equal((await ask('refund')).body.sources[0]?.title, 'Handbook')

      await api('DELETE', `/api/documents/${id}`)
      const { body } = await ask('refund')
      assert.deepEqual([body.statements, body.sources], [[], []])
    })

    askTest('does not show a quote that somebody deleted a moment ago', async ({ createDocument, api, ask, indexed, models }) => {
      const id = await createDocument({ content: doc('The refund takes nine days.') })
      await indexed()
      models.reply = async (...args) => {
        const edit = await api('PUT', `/api/documents/${id}/content`, { content: doc('Refunds are over.') })
        assert.equal(edit.status, 200)
        await api('GET', `/api/documents/${id}/content`)
        return firstLine(...args)
      }
      assert.deepEqual((await ask('refund')).body.statements, [])
    })

    askTest('finds words anywhere in a long document while the embedding model is down', async (server) => {
      const { createDocument, ask, models } = server
      models.embeddingStatus = () => 503
      await createDocument({ title: 'Long', content: doc(...Array.from({ length: 3000 }, (_, index) => `Line ${index} ${'filler '.repeat(20)}`), 'The Café opens at noon.') })
      await until(async () => (await ask('When do cafes open?')).body.sources[0]?.quote === 'The Café opens at noon', 'the last line is found')
      // It catches up by itself once the model is back.
      models.embeddingStatus = () => 200
      await until(async () => (await ask('noon')).body.upToDate, 'the index is up to date', 30_000)
    })

    askTest('a passage the embedding model refuses does not keep the others out', async ({ createDocument, ask, indexed, models }) => {
      models.embeddingStatus = (texts) => (texts.some((text) => text.includes('poison')) ? 400 : 200)
      await createDocument({ title: 'Bad', content: doc('This is poison.') })
      await createDocument({ title: 'Good', content: doc('Annual leave is 28 days.') })
      await indexed()
      assert.equal((await ask('vacation')).body.sources[0]?.title, 'Good')
      assert.equal((await ask('poison')).body.sources[0]?.title, 'Bad')
    })

    askTest('indexes documents from before and embeds them again for another model', async ({ createDocument, dataDir, indexed, models, app, ask }, t) => {
      await createDocument({ title: 'Old', content: doc('Annual leave is 28 days.') })
      await indexed()
      if (name !== 'sqlite') return
      await app.close()
      const config = askConfig(models.url)
      const again = await startServer(t, { ask: { ...config, embeddings: { ...config.embeddings!, model: 'other-model' } } }, dataDir)
      await until(() => models.requests.some((request) => request.body.model === 'other-model'), 'the other model is used')
      await until(async () => (await again.api('POST', '/api/ask', { question: 'vacation' })).body.sources[0]?.title === 'Old', 'it is found')
      void ask
    })

    askTest('finds a contradiction between documents and shows both sides as written', async ({ createDocument, api, indexed, models }) => {
      const handbook = await createDocument({ title: 'Handbook', content: doc('The annual leave is “28 days”.') })
      const contract = await createDocument({ title: 'Contract', content: doc('Vacation: 30 days a year.') })
      await createDocument({ title: 'Garage', content: doc('The vehicle is parked behind the house.') })
      await indexed()
      // The model gets the sides the wrong way round and changes the punctuation.
      models.compare = (passages) =>
        passages.every((passage) => ['Handbook', 'Contract'].includes(passage.document))
          ? { contradictions: [{ first: 'vacation - 30 days a year', second: 'The annual leave is "28 days"', bothCanBeTrue: false, explanation: ' 28 or 30 days? ' }] }
          : { contradictions: [] }
      const { status, body } = await api('POST', '/api/contradictions')
      assert.equal(status, 200)
      assert.deepEqual([body.compared, body.total, body.upToDate], [3, 3, true])
      // The two that mean the same come first, although they share hardly a word.
      const { body: found } = await api('POST', '/api/contradictions/check', { pair: body.pairs[0] })
      assert.deepEqual(found, {
        contradictions: [
          {
            text: '28 or 30 days?',
            quotes: [
              { documentId: contract, title: 'Contract', section: '', quote: 'Vacation: 30 days a year' },
              { documentId: handbook, title: 'Handbook', section: '', quote: 'The annual leave is “28 days' },
            ],
          },
        ],
      })
      for (const pair of body.pairs.slice(1)) {
        assert.deepEqual((await api('POST', '/api/contradictions/check', { pair })).body, { contradictions: [] })
      }
    })

    askTest('shows no contradiction that is not in the documents', async ({ createDocument, api, indexed, models }) => {
      const first = await createDocument({ title: 'A', content: doc('The gate closes at eight.') })
      await createDocument({ title: 'B', content: doc('The gate closes at nine.') })
      await indexed()
      const [pair] = (await api('POST', '/api/contradictions')).body.pairs
      const check = async () => (await api('POST', '/api/contradictions/check', { pair })).body.contradictions
      const [eight, nine] = ['The gate closes at eight.', 'The gate closes at nine.']
      models.compare = () => ({
        contradictions: [
          { first: 'The gate closes at ten.', second: nine, explanation: 'invented' },
          { first: eight, second: '', explanation: 'one side only' },
          { first: eight, second: eight.toUpperCase(), explanation: 'the same on both sides' },
          { first: eight, second: nine, bothCanBeTrue: true, explanation: 'harmless' },
          { first: eight, second: nine, explanation: ' ' },
        ],
      })
      assert.deepEqual(await check(), [])
      // Somebody corrects the text while the model is still thinking.
      models.compare = async () => {
        await api('PUT', `/api/documents/${first}/content`, { content: doc('The gate is always open.') })
        await api('GET', `/api/documents/${first}/content`)
        return { contradictions: [{ first: eight, second: nine, bothCanBeTrue: false, explanation: 'eight or nine' }] }
      }
      assert.deepEqual(await check(), [])
      await indexed()
      assert.equal((await api('POST', '/api/contradictions/check', { pair })).status, 404)
    })

    askTest('compares only documents the person may open', async ({ api, indexed, models }) => {
      await api('POST', '/api/documents', { id: 'team-a', title: 'Ours', content: doc('Our laptop code is 1111.') })
      await api('POST', '/api/documents', { id: 'TEAM-B', title: 'Theirs', content: doc('The laptop code is 2222.') })
      await api('POST', '/api/documents', { id: 'boss', title: 'Boss', content: doc('The laptop code is 3333.') })
      await indexed()
      const all = (await api('POST', '/api/contradictions')).body.pairs
      assert.equal(all.length, 3)
      const some = await token({ allowedDocumentNames: ['team-*'], readonlyDocumentNames: ['boss'] })
      const { body } = await api('POST', '/api/contradictions', undefined, some)
      assert.deepEqual([body.pairs.length, body.compared, body.total], [1, 2, 2])
      assert.deepEqual((await api('POST', '/api/contradictions', undefined, await token({}))).body.pairs, [])

      models.requests.length = 0
      const statuses = await Promise.all(all.map(async (pair: number[]) => (await api('POST', '/api/contradictions/check', { pair }, some)).status))
      assert.deepEqual(statuses.sort(), [200, 404, 404])
      assert.ok(!JSON.stringify(models.requests).includes('2222'))
    })

    askTest('a copy is not compared with its original', async ({ api, createDocument, indexed }) => {
      const id = await createDocument({ title: 'Plan', content: doc('The laptop is replaced after three years.') })
      await api('POST', `/api/documents/${id}/duplicate`)
      await indexed()
      const { body } = await api('POST', '/api/contradictions')
      assert.deepEqual([body.pairs, body.total], [[], 2])
    })

    askTest('works by words alone without an embedding model', async ({ createDocument, ask, indexed, models }) => {
      await createDocument({ title: 'Invoices', content: doc('Send every invoice to the office.') })
      await createDocument({ title: 'Other', content: doc('The office is closed on Sunday.') })
      await indexed()
      assert.equal((await ask('Where do invoices go?')).body.sources[0]?.title, 'Invoices')
      assert.deepEqual(models.embedded(), [])
    }, { embeddings: null })
  })
}

test('a broken answer model only affects questions', async (t) => {
  const models = await startFakeModels()
  const { api, createDocument } = await startServer(t, { ask: askConfig(models.url, { embeddings: null }) })
  t.after(() => models.close())
  const id = await createDocument({ content: doc('hello world') })
  const ask = (question = 'hello') => api('POST', '/api/ask', { question })
  await until(async () => (await ask()).body.sources.length === 1, 'the document is indexed')

  for (const reply of [{ status: 500 }, { status: 429 }, { status: 401 }, { raw: 'I cannot do that' }, { raw: '{"statements": 5}' }]) {
    models.reply = () => reply
    const { status, body } = await ask()
    assert.equal(status, 503, JSON.stringify(reply))
    assert.equal(body.error.code, 'unavailable')
    assert.ok(!JSON.stringify(body).includes(KEY))
  }
  assert.equal((await api('GET', `/api/documents/${id}/content`)).status, 200)

  // Servers that cannot enforce a format refuse the first request, and small models wrap their JSON in text.
  models.reply = (_question, _passages, { body }) =>
    body.response_format ? { status: 400 } : { raw: 'Here:\n```json\n{"statements":[{"text":"Hi","quotes":[{"passage":1,"quote":"hello world"}]}]}\n```' }
  assert.equal((await ask()).body.statements[0].text, 'Hi')
})

test('questions are limited per person and checked', async (t) => {
  const models = await startFakeModels()
  const { api, url } = await startServer(t, { ask: askConfig(models.url) })
  t.after(() => models.close())
  assert.equal((await (await fetch(`${url}/api/config`)).json() as any).askEnabled, true)
  for (const body of [{}, { question: '' }, { question: '  ' }, { question: 'x'.repeat(1001) }, { question: 5 }]) {
    assert.equal((await api('POST', '/api/ask', body)).status, 400)
  }
  assert.equal((await api('POST', '/api/ask', { question: 'x' }, 'wrong')).status, 401)
  const [ada, bob] = [await token({ sub: 'ada', allowedDocumentNames: ['*'] }), await token({ sub: 'bob', allowedDocumentNames: ['*'] })]
  const statuses: number[] = []
  for (let count = 0; count < 22; count++) statuses.push((await api('POST', '/api/ask', { question: 'x y' }, ada)).status)
  assert.deepEqual([statuses.filter((status) => status === 200).length, statuses.at(-1)], [20, 429])
  assert.equal((await api('POST', '/api/ask', { question: 'x y' }, bob)).status, 200)
})

test('looking for contradictions is limited per person and checked', async (t) => {
  const models = await startFakeModels()
  const { api, createDocument } = await startServer(t, { ask: askConfig(models.url, { embeddings: null }) })
  t.after(() => models.close())
  await createDocument({ content: doc('The gate closes at eight.') })
  await createDocument({ content: doc('The gate closes at nine.') })
  let pair: number[] = []
  await until(async () => (pair = (await api('POST', '/api/contradictions')).body.pairs[0]), 'both are indexed')
  for (const body of [{}, { pair: [1] }, { pair: [1, 2, 3] }, { pair: [1, 1] }, { pair: ['1', '2'] }, { pair: [0, 1] }, { pair: [1, 1e300] }]) {
    assert.equal((await api('POST', '/api/contradictions/check', body)).status, 400, JSON.stringify(body))
  }
  assert.equal((await api('POST', '/api/contradictions/check', { pair: [998, 999] })).status, 404)
  for (const [path, body, limit] of [['', undefined, 10], ['/check', { pair }, 80]] as const) {
    const ada = await token({ sub: 'ada', allowedDocumentNames: ['*'] })
    const statuses: number[] = []
    for (let count = 0; count <= limit; count++) statuses.push((await api('POST', `/api/contradictions${path}`, body, ada)).status)
    assert.deepEqual([statuses.filter((status) => status === 200).length, statuses.at(-1)], [limit, 429])
  }
  models.compare = () => ({ raw: '{"contradictions": 5}' })
  const broken = await api('POST', '/api/contradictions/check', { pair })
  assert.deepEqual([broken.status, broken.body.error.code], [503, 'unavailable'])
})

test('questions are still answered while many comparisons are running', async (t) => {
  const models = await startFakeModels()
  const { api, createDocument } = await startServer(t, { ask: askConfig(models.url, { embeddings: null }) })
  t.after(() => models.close())
  await createDocument({ content: doc('The gate closes at eight.') })
  await createDocument({ content: doc('The gate closes at nine.') })
  let pair: number[] = []
  await until(async () => (pair = (await api('POST', '/api/contradictions')).body.pairs[0]), 'both are indexed')
  // Enough text that finding pairs takes longer than sending the requests.
  const texts = Array.from({ length: 800 }, (_, index) => `topic${index % 200} number${index} ${'common words everywhere '.repeat(60)}`)
  await createDocument({ content: doc(...texts) })
  await until(async () => (await api('POST', '/api/contradictions')).body.compared > 500, 'the long document is indexed', 30_000)
  const pairings = (await Promise.all(Array.from({ length: 12 }, () => api('POST', '/api/contradictions')))).map(({ status }) => status)
  assert.ok(pairings.includes(200) && pairings.includes(503), pairings.join())
  assert.equal((await api('POST', '/api/contradictions')).status, 200)
  models.compare = () => ({ delayMs: 700 })
  const running = Array.from({ length: 10 }, async () => (await api('POST', '/api/contradictions/check', { pair })).status)
  await until(() => models.requests.length >= 8, 'the model is busy')
  assert.equal((await api('POST', '/api/ask', { question: 'gate' })).status, 200)
  const statuses = await Promise.all(running)
  assert.deepEqual([statuses.filter((status) => status === 200).length, statuses.filter((status) => status === 503).length], [8, 2])
})

test('without configuration nothing is sent anywhere', async (t) => {
  const { api, url } = await startServer(t)
  assert.equal((await (await fetch(`${url}/api/config`)).json() as any).askEnabled, false)
  for (const [path, input] of [['ask', { question: 'hello' }], ['contradictions', undefined], ['contradictions/check', { pair: [1, 2] }]] as const) {
    const { status, body } = await api('POST', `/api/${path}`, input)
    assert.deepEqual([status, body.error.code], [403, 'ask_disabled'])
  }
})

test('Claude is asked in its own format', async (t) => {
  const models = await startFakeModels()
  const answers = { provider: 'anthropic', model: 'claude-opus-5-6', baseUrl: models.url, apiKey: KEY } as const
  const { api, createDocument } = await startServer(t, { ask: askConfig(models.url, { answers, embeddings: null }) })
  t.after(() => models.close())
  await createDocument({ title: 'Greeting', content: doc('hello world') })
  const ask = () => api('POST', '/api/ask', { question: 'hello' })
  await until(async () => (await ask()).body.sources.length === 1, 'the document is indexed')
  const { path, headers, body } = models.requests.at(-1)!
  assert.equal(path, '/v1/messages')
  assert.equal(headers.authorization, `Bearer ${KEY}`)
  assert.deepEqual([body.model, body.fallbacks, body.output_config.format.type], ['claude-opus-5-6', 'default', 'json_schema'])

  models.reply = () => ({ raw: 'refusal' })
  assert.equal((await ask()).status, 503)
  models.reply = () => ({ status: 401 })
  assert.equal((await ask()).status, 503)
})

test('a document that crashes the index is set aside, and the others are still found', { timeout: 60_000 }, async (t) => {
  const models = await startFakeModels()
  const dataDir = await tempDir(t)
  const storage = openStorage({ databaseUrl: null, dataDir })
  await storage.migrate()
  await storage.createDocument({ id: 'fine', title: 'Fine', state: stateOf('Annual leave is 28 days.') })
  await storage.createDocument({ id: 'slow', title: 'Slow', state: wornDocument(3000, 700_000) })
  const { api } = await startServer(t, { ask: askConfig(models.url), shardUnresponsiveMs: 1000 }, dataDir)
  t.after(() => storage.close())
  t.after(() => models.close())
  await until(async () => (await storage.getDocument('slow'))!.status === 'quarantined', 'the document is set aside', 40_000)
  await until(async () => (await api('POST', '/api/ask', { question: 'vacation' })).body.sources?.[0]?.documentId === 'fine', 'the other one is found', 15_000)
  await until(async () => (await api('POST', '/api/ask', { question: 'vacation' })).body.upToDate, 'nothing is left to do', 30_000)
  assert.equal((await storage.getDocument('fine'))!.crashCount, 0)
})

test('too many questions at once are turned away, and the next ones are answered', async (t) => {
  const models = await startFakeModels()
  const { api, createDocument } = await startServer(t, { ask: askConfig(models.url, { embeddings: null }) })
  t.after(() => models.close())
  await createDocument({ content: doc('hello world') })
  const ask = () => api('POST', '/api/ask', { question: 'hello' })
  await until(async () => (await ask()).body.sources.length === 1, 'the document is indexed')
  models.reply = async (...args) => ({ ...(await firstLine(...args)), delayMs: 500 })
  const statuses = (await Promise.all(Array.from({ length: 10 }, ask))).map((answer) => answer.status)
  assert.deepEqual([statuses.filter((status) => status === 200).length, statuses.filter((status) => status === 503).length], [8, 2])
  assert.equal((await ask()).status, 200)
})
