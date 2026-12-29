# Configuration

All settings are environment variables of the server. It refuses to start when one is invalid.

| Variable | Default | |
|---|---|---|
| `JWT_SECRET` | required | Signs and checks user tokens (HS256). At least 32 characters |
| `API_SECRET` | off | Full API access for your backend. At least 32 characters |
| `WORKSPACE_PASSWORD` | off | Lets people log in to the bundled editor. Everybody with it can edit every document |
| `PORT`, `HOST` | `8080`, `0.0.0.0` | Where the server listens |
| `DATA_DIR` | `./data` | SQLite database and uploaded files |
| `DATABASE_URL` | off | `postgres://…` to keep documents in Postgres. Uploaded files stay in `DATA_DIR` |
| `CORS_ORIGINS` | none | Websites that may use the API and WebSocket from a browser, separated by commas, or `*` |
| `TRUST_PROXY` | `0` | How many reverse proxies are in front of the server, so login attempts are limited per real client. Each must add the address it sees to `X-Forwarded-For`. Too high a number lets clients invent an address. Docker Compose sets `1` for the web container; use `2` if your own proxy is in front of it |
| `LOG_LEVEL` | | `silent` turns logs off |

## Performance and safety

| Variable | Default | |
|---|---|---|
| `SHARDS` | CPU cores − 1, at most 4 | Worker threads that host documents |
| `SHARD_MEMORY_MB` | `1024` | Heap limit of each worker thread. A worn document needs about 11 times its stored size. When a shard is full, further documents have to wait |
| `SHARD_UNRESPONSIVE_SECONDS` | `30` | A worker thread that does not answer for this long is replaced |
| `QUARANTINE_AFTER` | `2` | Crashes while loading, in a row, after which a document is set aside |
| `MAX_DOCUMENT_MB` | `64` | Bigger documents open read-only |
| `MAX_MESSAGE_MB` | `16` | Largest WebSocket message and API body |
| `MAX_UPLOAD_MB` | `10` | Largest image. With the bundled web container also raise `client_max_body_size` above 25 MB |
| `STORE_DEBOUNCE_MS` | `500` | Pause in typing after which changes are saved |
| `COMPACT_AFTER_UPDATES` | `100` | Saves after which the update log is merged |
| `AUTO_VERSION_MINUTES` | `10` | Time between automatic versions, `0` turns them off |

## Questions about the documents

"Ask your documents" is off until you set `ASK_PROVIDER`. It answers from the documents the person asking
may open, and shows the exact passages. The same settings turn on "Check for contradictions", which asks the
model up to 40 times for each check. With a provider that charges for use, that costs more than a question.

| Variable | Default | |
|---|---|---|
| `ASK_PROVIDER` | off | `anthropic` for Claude, or `openai` for any server with an OpenAI-compatible API, such as Ollama, vLLM or LM Studio |
| `ASK_API_KEY` | | Required for `anthropic`. Other servers may not need one |
| `ASK_MODEL` | `claude-opus-5-6` with `anthropic` | The model that writes the answers. Required for `openai` |
| `ASK_BASE_URL` | `https://api.anthropic.com` with `anthropic` | Required for `openai`, normally ending in `/v1` |
| `EMBEDDING_MODEL`, `EMBEDDING_BASE_URL` | off | An OpenAI-compatible embedding model, to also find passages that say the same in other words. Without it, the search goes by words only |
| `EMBEDDING_API_KEY` | | If the embedding server needs one. `ASK_API_KEY` is never sent there |
| `EMBEDDING_DOCUMENT_PREFIX`, `EMBEDDING_QUERY_PREFIX` | none | Text that some embedding models expect before each passage or question. See the description of the model |
| `ASK_INDEX_DELAY_SECONDS` | `10` | How long a document has to rest before its changes can be found. One that is edited without a pause is indexed every 5 minutes |

For example, with everything on your own server:

```bash
ASK_PROVIDER=openai
ASK_BASE_URL=http://localhost:11434/v1
ASK_MODEL=your-chat-model
EMBEDDING_BASE_URL=http://localhost:11434/v1
EMBEDDING_MODEL=your-embedding-model
```

Inside Docker, `localhost` is the container itself: use an address of the model server that the container
can reach.

A model you run yourself needs a context of about 16,000 tokens. Many model servers start with much less
and silently cut off the beginning, which shows as poor answers or none at all.

### What is sent to whom

| To | When | What |
|---|---|---|
| `ASK_BASE_URL` | Somebody asks | The question, and up to 12 passages of at most 1,500 characters with the title and headings of their documents. Only from documents that this person may open |
| `ASK_BASE_URL` | Somebody checks for contradictions | Up to 40 pairs of such passages, with the title and headings of their documents. Only from documents that this person may open |
| `EMBEDDING_BASE_URL` | A document was created or changed, and once for all existing documents | The complete text of **every** document in small pieces, with titles and headings |
| `EMBEDDING_BASE_URL` | Somebody asks | The question |

Names of people, comments and images are not sent, unless they are written in the text itself. Without
these settings, nothing is sent anywhere. To keep everything on your own machines, let both addresses point
to them.

Changing `EMBEDDING_MODEL` or `EMBEDDING_DOCUMENT_PREFIX` sends all documents to the new model once. Until
that is done, questions are answered with what is ready.

## Webhooks

| Variable | |
|---|---|
| `WEBHOOK_URL` | Receives events, see [the API](api.md#webhooks) |
| `WEBHOOK_SECRET` | Signs them. At least 16 characters, required with `WEBHOOK_URL` |

## Backups

- **SQLite**: `sqlite3 data/inkhive.db ".backup backup.db"` works while the server runs. Do not just copy
  the file. Also copy `data/files`.
- **Postgres**: `pg_dump`, and copy `data/files`.
