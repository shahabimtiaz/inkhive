# Inkhive

[![CI](../../actions/workflows/ci.yml/badge.svg)](../../actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Self-hosted real-time collaboration for [Tiptap](https://tiptap.dev), with a complete editor included.**
Run it with one command, keep your documents on your own server, and open even heavy documents without
freezing anybody else.

- **Live editing** with named cursors, presence and offline support
- **Version history**: automatic and named versions, preview, one-click restore
- **Comments** with threads, replies and resolve
- **Ask your documents**: answers with the exact passages they come from, by Claude or a model on your own
  server. Off until you [set it up](docs/configuration.md#questions-about-the-documents)
- **Check for contradictions**: the same model compares related passages and shows both quotes side by side
- **REST API** to read and write documents as JSON, live into open editors, and signed **webhooks**
- **Permissions** per document with JWTs from your own backend, including read-only access
- **SQLite or Postgres**. No Redis, no object storage, nothing else to run
- **Built for worn documents**: see [why Yjs documents get slow](docs/architecture.md) and what this does about it

It speaks the [Hocuspocus](https://github.com/ueberdosis/hocuspocus) protocol, so existing Tiptap editors
connect with the standard provider.

![Three people write in the same document, with their names at their cursors](docs/editor.png)

> Inkhive is an independent project, not affiliated with or endorsed by Tiptap GmbH.

## What it looks like

**Ask your documents.** Every answer names the passages it is based on, and one click opens the document there.

![A question about hotel costs, answered with two quoted passages and the first one marked in the document](docs/ask.png)

**Check for contradictions.** The first result is a real contradiction, the second a false alarm: that is why both
quotes are always shown.

![Two possible contradictions, each with both quotes side by side](docs/contradictions.png)

| Comments | Versions |
|---|---|
| ![A comment with a reply next to the text it is about](docs/comments.png) | ![An older version with a button to restore it](docs/versions.png) |
| **Dark mode and outline** | **On a phone** |
| ![The editor in dark mode with the outline open](docs/dark.png) | <img src="docs/phone.png" alt="The editor on a phone" width="150"> |

*All documents are invented. The answers come from a small model running on a laptop.*
## Quick start

You need Docker and Node.js (only to generate secrets). Clone this repository, then run in its folder:

```bash
npm run setup
```

```bash
docker compose build
```

```bash
docker compose up -d
```

Open <http://localhost:3080> and log in with any name and the password that `npm run setup` printed. It is also
in `.env` as `WORKSPACE_PASSWORD`.

To update, get the new source and run the last two commands again. Keep them apart: with `up --build`, some
versions of Docker Compose build the new image but leave the old one running.

For Postgres, put `-f docker-compose.yml -f docker-compose.postgres.yml` after `docker compose` in both.
To work on Inkhive itself, see [CONTRIBUTING.md](CONTRIBUTING.md).

## Use it with your own editor

Let your backend sign a token for each user (HS256 with `JWT_SECRET`):

```js
import { SignJWT } from 'jose'

const token = await new SignJWT({ name: 'Ada', allowedDocumentNames: ['team-42-*'], readonlyDocumentNames: ['handbook'] })
  .setProtectedHeader({ alg: 'HS256' })
  .setSubject('user-7')
  .setExpirationTime('1h')
  .sign(new TextEncoder().encode(process.env.JWT_SECRET))
```

Create a document from your backend:

```bash
curl -X POST https://docs.example.com/api/documents -H "Authorization: Bearer $API_SECRET" -H "Content-Type: application/json" -d '{"id":"team-42-notes","title":"Notes"}'
```

Connect in the browser:

```js
import { HocuspocusProvider } from '@hocuspocus/provider'
import { Editor } from '@tiptap/core'
import Collaboration from '@tiptap/extension-collaboration'
import StarterKit from '@tiptap/starter-kit'
import * as Y from 'yjs'

const id = 'team-42-notes'
const document = new Y.Doc()

const provider = new HocuspocusProvider({
  url: `wss://docs.example.com/collab/${id}`,
  name: id,
  token,
  document,
  // Wait for the content before showing an editable page.
  onSynced: () =>
    new Editor({
      element: window.document.querySelector('#editor'),
      extensions: [StarterKit.configure({ undoRedo: false }), Collaboration.configure({ document })],
    }),
})
```

If your website runs on another address than Inkhive, add it to `CORS_ORIGINS`. For documents that open
faster still, load `GET /api/documents/:id/state` first, as described in [the API](docs/api.md).

## Move existing documents here

Send any stored Yjs state. Both Yjs encodings work:

```bash
curl -X POST "http://localhost:8080/api/documents/$ID/state?encoding=v1" -H "Authorization: Bearer $API_SECRET" -H "Content-Type: application/octet-stream" --data-binary @document.bin
```

Tiptap JSON can be sent as `content` when creating a document.

## How it performs

`npm run bench` opens a 2,000 paragraph document with 60,000 scattered edits (1.8 MB). On a 16-core laptop, middle of four runs:

| | Decode, re-encode, decode on the main thread¹ | Inkhive |
|---|---|---|
| Longest freeze of the server, 1 person opens it | 1,275 ms | 3 ms |
| Longest freeze of the server, 25 people open it | 2,598 ms | 70 ms |
| Server CPU, 1 person opens it | 3,121 ms | 800 ms |
| Until the content is visible | 2,816 ms | 650 ms |

¹ A typical Hocuspocus 2 setup that returns a `Y.Doc` from `onLoadDocument`, with MongoDB, measured with the
same document on the same machine.

## Documentation

- [API: REST, WebSocket, webhooks](docs/api.md)
- [Configuration and backups](docs/configuration.md)
- [Architecture and limits](docs/architecture.md)
- [Security](SECURITY.md)

## License

[MIT](LICENSE)
