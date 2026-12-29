# API

Base URL: the server (default `http://localhost:8080`). Bodies are JSON unless noted.
Errors always look like `{ "error": { "code": "not_found", "message": "…" } }`.

| Status | `code` | |
|---|---|---|
| 400 | `bad_request` | The message says what is wrong |
| 401 | `unauthorized`, `wrong_password` | No valid credential, or a failed login |
| 403 | `forbidden`, `login_disabled`, `ask_disabled` | Not allowed, or no `WORKSPACE_PASSWORD` or `ASK_PROVIDER` is set |
| 404 | `not_found` | Does not exist, or this token has no access to it |
| 409 | `conflict` | The `id` is taken, or belonged to a deleted document |
| 413 | `too_large` | Above `MAX_MESSAGE_MB` or `MAX_UPLOAD_MB` |
| 415 | `unsupported_type` | Not one of the supported image types |
| 423 | `quarantined` | The document crashed the server repeatedly and was set aside |
| 429 | `too_many_requests` | More than 10 logins or 20 questions a minute, or too many [comparisons](#post-apicontradictions) |
| 503 | `unavailable` | Try again in a moment |

## Authentication

Send `Authorization: Bearer <credential>`, where the credential is either:

- **the API secret** (`API_SECRET`): full access, for your own backend only; or
- **a JWT** signed with HS256 using `JWT_SECRET`, for browsers.

JWT claims:

| Claim | Meaning |
|---|---|
| `sub` (required) | user id |
| `name` | display name |
| `allowedDocumentNames` | document ids the user may **write**. `*` matches everything, `team-a-*` matches a prefix |
| `readonlyDocumentNames` | document ids the user may only **read**. Wins over `allowedDocumentNames` when both match |
| `exp` | expiry, enforced on open connections too |

A token with neither list has no access. Creating a document without choosing an `id` requires `*`.

## Endpoints

| Method and path | Body | Returns |
|---|---|---|
| `GET /api/config` (public) | | `{ loginEnabled, askEnabled, maxUploadBytes, version }` |
| `POST /api/login` (public) | `{ name, password }` | `{ token, user: { id, name } }` or 401 |
| `GET /api/me` | | `{ user: { id, name }, admin }` |
| `GET /api/documents?query=&limit=50&cursor=` | | `{ documents: Doc[], nextCursor: string \| null }`, newest change first. `query` matches title and body text |
| `POST /api/documents` | `{ title?, id?, content? }` | 201 `Doc` (409 if `id` exists or existed before) |
| `GET /api/documents/:id` | | `Doc` |
| `PATCH /api/documents/:id` | `{ title }` | `Doc` |
| `DELETE /api/documents/:id` | | 204. Connected editors are disconnected. The id cannot be used again |
| `POST /api/documents/:id/duplicate` | | 201 `Doc` |
| `GET /api/documents/:id/state` | | binary, see below |
| `POST /api/documents/:id/state?encoding=v1\|v2` | a complete Yjs state as `application/octet-stream` | `{ ok: true }`. Merges it into the document, for imports |
| `GET /api/documents/:id/content?format=json\|text` | | `{ content }` |
| `PUT /api/documents/:id/content` | `{ content, mode?: "replace" \| "append" }` | `{ ok: true }`. Open editors update live |
| `POST /api/documents/:id/release` (API secret) | | `Doc`. Lifts a quarantine |
| `GET /api/documents/:id/versions` | | `{ versions: Version[] }`, newest first |
| `POST /api/documents/:id/versions` | `{ label? }` | 201 `Version` |
| `GET /api/documents/:id/versions/:versionId/content` | | `{ content }` (Tiptap JSON) |
| `PATCH /api/documents/:id/versions/:versionId` | `{ label }` | `Version` |
| `POST /api/documents/:id/versions/:versionId/restore` | | `{ ok: true, backupVersionId }`. Open editors update live |
| `DELETE /api/documents/:id/versions/:versionId` | | 204 |
| `POST /api/documents/:id/files` | multipart, field `file` | 201 `{ id, url, name, size, type }` (PNG, JPEG, GIF, WebP, AVIF) |
| `GET /api/files/:id` (public, unguessable id) | | the file |
| `POST /api/ask` | `{ question }` | `Answer`, see below |
| `POST /api/contradictions` | | pairs of passages to compare, see below |
| `POST /api/contradictions/check` | `{ pair }` | `{ contradictions: Contradiction[] }`, see below |
| `GET /health`, `GET /ready`, `GET /metrics` | | liveness, readiness, Prometheus metrics |

```ts
type Doc = {
  id: string; title: string; createdAt: string; updatedAt: string; sizeBytes: number
  status: 'ok' | 'quarantined'
  access: 'write' | 'read' // also 'read' for everybody once the document exceeds MAX_DOCUMENT_MB
}
type Version = {
  id: string; label: string | null; author: string | null; createdAt: string; sizeBytes: number
  pinned: boolean // created by a person or given a label: never removed by retention
}
```

When a request that changes content answers 503 with "The latest changes could not be saved yet", the
change is already visible to connected editors and the server keeps trying to save it. Sending an
`append` again would add it twice.

Titles have at most 300 characters, version labels 200.

`content` is Tiptap/ProseMirror JSON (`{ "type": "doc", "content": [...] }`).

### `GET /api/documents/:id/state`

The stored document as a list of Yjs v1 updates, each prefixed by its length (unsigned 32-bit,
big endian). Apply all of them to a `Y.Doc` **before** opening the WebSocket: the server then only
sends what is missing instead of encoding the whole document for every client.

### `POST /api/ask`

Answers a question (at most 1,000 characters) from the documents this credential may open. Needs
[an AI model](configuration.md#questions-about-the-documents); without one the answer is 403
`ask_disabled`, and `askEnabled` in `/api/config` is `false`.

```ts
type Answer = {
  statements: { text: string; sources: number[] }[] // together the answer, in reading order
  sources: {
    number: number // what `sources` of a statement refers to, counted from 1
    documentId: string; title: string
    section: string // the headings above the passage, may be empty
    quote: string // exactly as it is written in the document
  }[]
  upToDate: boolean // false while recent changes cannot be found yet
}
```

- Every quote was found in the current text of its document. Statements without such a quote are left
  out. That proves where a statement comes from, not that the model understood it correctly.
- Without any statement, the documents do not answer the question.
- `text`, `title`, `section` and `quote` are plain text. A model or another person wrote them, so never
  insert them as HTML.
- An answer can take up to two minutes. Closing the connection cancels the question.
- Each user may ask 20 questions a minute. The API secret has no such limit, and searches all documents:
  to answer for one of your users, send a token of that user.
- 503 means that the model did not answer, or that eight questions are being answered already.

### `POST /api/contradictions`

Finds places where the documents this credential may open contradict each other. Needs the same model as
questions. It takes two steps, so that you can show progress and stop at any time. The first names the
passages that are most alike, without asking the model:

```ts
type RelatedPassages = {
  pairs: [number, number][] // at most 40, closest first
  compared: number; total: number // passages considered, and all there are: at most the 2,000 newest are considered
  upToDate: boolean // false while recent changes cannot be found yet
}
```

Then send each pair to `POST /api/contradictions/check` as `{ "pair": [12, 40] }`. Every call asks the model
once:

```ts
type Contradiction = {
  text: string // what the difference is, in the model's words
  quotes: [Quotation, Quotation]
}
type Quotation = { documentId: string; title: string; section: string; quote: string }
```

- Both quotes were found in the current text of their documents. The judgement is the model's: it can miss
  a contradiction, or see one where there is none. Show both sides.
- Both quotes can come from the same document. Copies of a passage are not compared with each other, but
  can lead to the same contradiction more than once.
- 404 means that one of the passages was changed or deleted since. Skip the pair, or start again.
- Each user may start 10 times and check 80 pairs a minute. The API secret has no such limit.
- 503 means that the model did not answer, or that many comparisons are running already.
- As with answers, never insert any of the text as HTML.

## WebSocket

`/collab/:id` speaks the Hocuspocus protocol, so the standard provider works:

```ts
new HocuspocusProvider({ url: `wss://your-host/collab/${id}`, name: id, token: jwt, document })
```

`name` must equal the id in the path. One socket carries one document.

If the server refuses access, `onAuthenticationFailed({ reason })` is called with one of:
`unauthorized`, `forbidden`, `not-found`, `quarantined`. When the server cannot read the document
right now, or has no memory left for it, the socket is closed with code 1013 and the reason
`unavailable`. The provider tries again by itself; you never get an empty document instead. Treat any
other reason you do not know as temporary too.

The server sends stateless JSON messages: `{ "type": "restored", "versionId" }`,
`{ "type": "deleted" }`, `{ "type": "saved", "at": "<ISO date>" }` and `{ "type": "save-delayed" }`
(the database refused a save; the server keeps the change in memory and retries every 5 seconds).
`saved` means that everything the server has received so far is in the database.

Presence works as usual through `provider.awareness`. In `user`, the server always sets `id` and `name`
to the values from the token, so nobody can pose as somebody else. Other fields, such as `color`, are
yours.

## Webhooks

Set `WEBHOOK_URL` and `WEBHOOK_SECRET`. Events: `document.created`, `document.updated`,
`document.deleted`, `document.restored`, `document.quarantined`, `version.created`.

```json
{ "event": "document.updated", "documentId": "…", "at": "…", "data": {} }
```

Each request has `X-Inkhive-Signature: sha256=<hex HMAC of the raw body>`. Failed deliveries are
retried 3 times with backoff.
