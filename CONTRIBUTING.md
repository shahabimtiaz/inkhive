# Contributing

Thank you for helping. Small pull requests with a clear purpose are the easiest to review. For bigger
changes please open an issue first.

## Development

With Docker, nothing else is needed. Changes to the source show up at once:

```bash
npm run docker:dev   # http://localhost:3090, password "development"
```

Or with Node.js 22.18 or newer. No database is required:

```bash
npm install
npm run setup        # creates .env and prints the password for the editor
npm run dev:server   # http://localhost:8080
npm run dev:web      # http://localhost:3090, in a second terminal
```

The server runs its TypeScript directly with Node.js, without a build step.

## Environments

They share no data, secrets, containers or ports, so all of them can run at the same time.

| | Start | Address | Secrets | Data |
|---|---|---|---|---|
| Development | `npm run docker:dev` | <http://localhost:3090> and `:8080`, this computer only | public, in `docker-compose.dev.yml` | volume `inkhive-dev_data` |
| Test | `npm test`, `npm run test:e2e` | ports 5183 to 5185 and 8183 to 8185 | random for every run | temporary folder |
| Production | `docker compose build && docker compose up -d` | <http://localhost:3080> | your `.env` | volume `inkhive_data` |

If a development port is taken, set `DEV_WEB_PORT` or `DEV_SERVER_PORT`. To start over with empty data:
`docker compose -f docker-compose.dev.yml down -v`.

## Checks

```bash
npm run typecheck
npm test
npm run build
npx playwright install chromium && npm run test:e2e
npm run bench        # when you change loading or saving
```

To run the storage tests on Postgres too, set `TEST_DATABASE_URL` to an empty database.
`TEST_LOGS=1` shows server logs during tests. No test asks a real AI model: `apps/server/test/fake-models.ts`
stands in for it.

## What to keep in mind

Read [docs/architecture.md](docs/architecture.md) first. Three rules matter more than anything else:

1. Never turn a failed read into an empty document, on the server or in the editor.
2. Never decode a document on the main thread of the server.
3. A bug fix comes with a test that fails without it.
