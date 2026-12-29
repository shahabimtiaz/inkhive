# Changelog

## 0.1.0

First release: collaboration server, editor, REST API, webhooks, version history and comments, with SQLite
or Postgres.

"Ask your documents" answers questions with the exact passages the answer comes from. It is off until an AI
model is [set up](docs/configuration.md#questions-about-the-documents): Claude, or one on your own server.
"Check for contradictions" uses the same model to compare related passages, and shows both quotes side by side.

Made to survive trouble, with a test for each of these:

- Edits stay in memory until they are saved, also when the database fails and everybody leaves.
- A document that is too heavy, a full worker thread, a locked SQLite file or a dropped Postgres
  connection affects neither the process nor other documents.
- A document that could not be read is never shown as an empty one, or as missing access.
- The id of a deleted document cannot be used again.
- A change from somebody else never brings an old selection back, which the next letter would replace.
- Upper and lower case count in permissions on SQLite too: `team-*` does not list titles of `TEAM-…`.

Known limits are listed in [the architecture](docs/architecture.md#limits).
