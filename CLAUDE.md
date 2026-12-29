# Inkhive

Open-source, self-hosted collaboration server and editor for Tiptap. Everything here is public: no
private names, addresses, secrets or code from other projects.

- `apps/server`: Node.js, Fastify, Hocuspocus in worker threads, SQLite or Postgres
- `apps/web`: React, Vite, Tiptap, served by nginx in production
- `e2e`: Playwright tests of both together

Read `docs/architecture.md` before changing how documents are loaded or saved, and keep to the three
rules in `CONTRIBUTING.md`. `docs/api.md` is the contract between server and editor: change it in the
same step as the code.

Commands, checks and the development, test and production environments are described in
`CONTRIBUTING.md`. Node.js runs the server's TypeScript directly, so only erasable syntax works, and
imports name the `.ts` file.
