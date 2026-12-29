import { type Browser, expect, type Page, test } from '@playwright/test'
import { SignJWT } from 'jose'

export { expect, test }

export interface Person {
  page: Page
  editor: ReturnType<Page['getByTestId']>
  /** Problems the browser reported that no test expects. */
  errors: string[]
}

const secret = () => new TextEncoder().encode(process.env.E2E_JWT_SECRET)

export const tokenFor = (name: string, claims: object = { allowedDocumentNames: ['*'] }) =>
  new SignJWT({ name, ...claims })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(`user-${name.toLowerCase()}`)
    .setExpirationTime('1h')
    .sign(secret())

export const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
export const documentOf = (...lines: string[]) => ({ type: 'doc', content: lines.map(paragraph) })

const SHARED_SERVER = 'http://localhost:8183'
let server = SHARED_SERVER
/** For a test file that starts a server of its own. Without an address, back to the one for all. */
export const useServer = (url = SHARED_SERVER) => void (server = url)

/** Calls the server directly, the way somebody's own backend would. */
export async function api(method: string, path: string, body?: unknown): Promise<any> {
  const response = await fetch(`${server}/api${path}`, {
    method,
    headers: {
      authorization: `Bearer ${process.env.E2E_API_SECRET}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
  return response.status === 204 ? undefined : response.json()
}

export async function createDocument(content?: object, title = 'Test document'): Promise<string> {
  return (await api('POST', '/documents', { title, ...(content && { content }) })).id
}

export const storedText = async (id: string): Promise<string> =>
  (await api('GET', `/documents/${id}/content?format=text`)).content

/** A person with a browser of their own. */
export async function join(browser: Browser, name: string, claims?: object): Promise<Person> {
  const context = await browser.newContext()
  const page = await context.newPage()
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(`/#token=${await tokenFor(name, claims)}`)
  await expect(page.getByTestId('home')).toBeVisible()
  return { page, editor: page.getByTestId('editor'), errors }
}

export async function open(person: Person, id: string): Promise<void> {
  await person.page.goto(`/d/${id}`)
  await expect(person.editor).toBeVisible()
  await expectSaved(person.page)
}

export const expectSaved = (page: Page) =>
  expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved')

/** Compares the document text, without the name labels at other people's carets. */
export const expectText = (person: Person, text: string) =>
  expect
    .poll(() =>
      person.editor.evaluate((element) => {
        const copy = element.cloneNode(true) as HTMLElement
        copy.querySelectorAll('.ProseMirror-widget').forEach((widget) => widget.remove())
        return copy.textContent!.replaceAll('\u2060', '')
      }),
    )
    .toBe(text)

/**
 * Clicks into the text and waits as long as a person needs to reach the keyboard. For 200 ms after
 * the editor gets the focus, ProseMirror takes a jump to the very start for a known mistake of
 * Chrome and undoes it.
 */
export async function clickInto(person: Person, target = person.editor): Promise<void> {
  await target.click()
  await person.page.waitForTimeout(250)
}

/** Puts the caret at one end of the text, the same way on every system. */
export async function caretTo(person: Person, end: 'start' | 'end'): Promise<void> {
  await clickInto(person)
  await person.page.keyboard.press('ControlOrMeta+a')
  await person.page.keyboard.press(end === 'start' ? 'ArrowLeft' : 'ArrowRight')
}

/** A switch for the connection to the server. The page itself still loads. */
export async function network(page: Page) {
  let online = true
  const sockets = new Set<{ close(): Promise<void> }>()
  await page.route('**/api/**', (route) => (online ? route.continue() : route.abort()))
  await page.routeWebSocket('**/collab/**', (socket) => {
    if (!online) return void socket.close()
    socket.connectToServer()
    sockets.add(socket)
  })
  return {
    goOffline: async () => {
      online = false
      await Promise.all([...sockets].map((socket) => socket.close()))
      sockets.clear()
    },
    goOnline: () => {
      online = true
    },
  }
}

/**
 * Decides when messages from the server reach the page. Call it before the document is opened.
 *
 * Browsers report a moved caret a little later, and the editor must not be misled in between. That
 * takes a few milliseconds, too short to hit by chance, so the report is held back here as well.
 */
export async function holdMessages(page: Page) {
  await page.addInitScript(() => {
    const held: [WebSocket, unknown][] = []
    let holding = false
    let reportCaret = true
    window.addEventListener('selectionchange', (event) => {
      if (event.isTrusted && !reportCaret) event.stopImmediatePropagation()
    }, { capture: true })
    window.WebSocket = class extends WebSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols)
        this.addEventListener('message', (event) => {
          if (!holding || !event.isTrusted) return
          event.stopImmediatePropagation()
          held.push([this, event.data])
        })
      }
    }
    const deliver = () => {
      holding = false
      for (const [socket, data] of held.splice(0)) socket.dispatchEvent(new MessageEvent('message', { data }))
    }
    Object.assign(window, {
      holdMessages: () => (holding = true),
      releaseMessages: async (when: 'before' | 'after', moveCaret: () => void) => {
        reportCaret = false
        if (when === 'after') moveCaret()
        deliver()
        if (when === 'before') moveCaret()
        await new Promise((resolve) => setTimeout(resolve, 50))
        reportCaret = true
      },
    })
  })
  return {
    hold: () => page.evaluate('holdMessages()'),
    /** Delivers what was held right before or after the caret moves. */
    release: (when: 'before' | 'after', moveCaret: () => void) => page.evaluate(`releaseMessages('${when}', ${moveCaret})`),
  }
}
