# Architecture

```
 browser ──HTTP──►  main thread: REST API, files, auth, health
         ──WS────►       │ passes frames on without decoding them
                         ├──► shard 0  (worker thread, Hocuspocus)  documents A, D, …
                         ├──► shard 1  (worker thread, Hocuspocus)  documents B, C, …
                         ├──► readers      (worker threads) JSON, text, versions, copies
                         ├──► maintenance  (worker thread)  compaction
                         └──► index, search (worker threads, only with "Ask your documents")
                                   │
                         SQLite or Postgres: snapshot + update log per document
```

## Why documents are slow to load

A Yjs document keeps a small record for every separate edit, also for deleted text. A 2 MB document that
was edited for months can hold hundreds of thousands of them, and all have to be decoded and linked in
memory before anybody can edit. That is pure CPU work which blocks its JavaScript thread. A typical setup
makes it worse:

1. The stored state is decoded into one document, encoded again, and decoded into the live document.
2. The complete state is encoded again for every client that connects.
3. All of it happens on the thread that also answers health checks and every other user. While it is
   blocked, clients time out and reconnect, the unused document is unloaded, and loading starts over.
4. When loading fails, an empty document is used instead. Clients show a blank page, and the first
   keystroke saves the blank over the real content.

## What Inkhive does

**Decode once.** The stored bytes go straight into the live document. Compaction happens at other times,
in a separate thread.

**Clients fetch the stored state over HTTP first** (`GET /api/documents/:id/state`). The server sends the
bytes as they are. When the WebSocket connects, only the difference is exchanged. The editor also keeps a
local copy, so documents open at once and can be edited offline.

**Shards.** A document always belongs to one worker thread, chosen by its id. Loading a heavy document
only delays documents on the same shard.

**Crashes stay small.** Each shard has a memory limit and has to answer a ping every second. A shard that
dies or hangs is replaced. Its clients reconnect by themselves and send again what was not saved. If the
same document kills its shard twice in a row while loading, it is quarantined: opening it is refused with
a clear message instead of crashing the shard forever. Nothing is deleted, and
`POST /api/documents/:id/release` lets you try again, for example with a higher `SHARD_MEMORY_MB`.

**Only the guilty document is blamed.** When other documents were loaded too, the shard may simply have
been full. The suspect is then loaded once more in a separate thread, and only a crash there counts.
Opening a document successfully resets its count. Readers follow the same rule.

**A full shard turns newcomers away.** Before it decodes another document, a shard estimates whether the
document fits into its memory limit. If not, the client is asked to try again later, and the people who
are already connected notice nothing.

**A failed read is never an empty document.** The connection is refused and the client tries again.

**Saving only appends.** A save adds the new changes to a log. No save can replace existing content, and
its cost depends on the size of the change, not of the document. Compaction later merges the log into the
snapshot in one transaction, and gives up if anything else changed the snapshot in the meantime.

**Nothing leaves the memory before it is saved.** When the database refuses a save, the document stays
loaded, also after everybody has left, and the save is tried again every 5 seconds. Clients hear `saved`
only when nothing is left to save.

**Waiting never blocks.** SQLite normally waits for a lock by stopping the whole thread. Here a busy
database is asked again a few milliseconds later, and the thread keeps serving everybody in between.
Documents sent or read as JSON are converted in worker threads, never on the main thread.

**Ids are used once.** The id of a deleted document is refused for new ones. Otherwise somebody who was
offline during the deletion would later merge the old content into the new document.

**Unknown content is protected.** Tiptap deletes nodes its schema does not know, for everybody. The
bundled editor checks a document before opening it and refuses if it contains unknown types.

## Questions about the documents

The index lives in the same database: documents are split into passages at their headings, each with its
searchable words and, if there is an embedding model, a vector. One thread keeps it up to date, another one
searches it, so neither a heavy document nor a slow model delays editing.

**What is stale is read from the database.** A restart, a crash or a model that is down for a day only
delays indexing. An edit changes only the passages around it, and only those get a new vector.

**One pass over all passages.** A question looks at every passage the person may open, by words and by
meaning, and combines both rankings. Questions that wait at the same time and have the same access share one
read, so there is no cache that could be outdated or fill the memory.

**The model is not trusted.** It has to give a quote for every statement. The server looks for each quote in
the document as it is now, and leaves out what it does not find. Permissions are applied before the search,
and a second time before anything is sent to the model. Everything it returns is shown as plain text.

**Contradictions are looked for pair by pair.** The search thread pairs the passages that are most alike, by
words and by meaning, and the editor has one pair after the other compared. The server keeps nothing in
between, so stopping, a restart or an edit in the meantime costs at most one pair. A small model judges two
passages much better than twelve at once. A contradiction is shown only if both of its quotes are found.

## Limits

- One server process per database. Shards use several cores, but documents are not shared between
  machines. To grow further, run several instances with separate databases and route by document id.
- Decoding still takes about 0.3 seconds per 100,000 edit records on a recent laptop. It just no longer
  stops anybody else.
- Changes the database has not accepted yet exist only in memory. If the server is killed, or stopped
  while the database still refuses to save, they are lost on the server. Open editors still have them
  and send them again. Changes made through the REST API are gone, and it had answered those with 503.
- When another program holds the SQLite write lock for more than 10 seconds, API calls that write answer
  503. Reading goes on.
- The memory a document needs is estimated from its stored size, about 11 times as much for a worn one.
  Plain documents need less, so a nearly full shard may turn one away that would just have fitted.
- Worker threads share one process. A thread that exceeds its memory limit is stopped on its own, but a
  single allocation of more than 16 MB at that very moment could still end the process. We could not
  cause this with documents of up to 3 million edits. Let your service manager restart the server, as
  Docker Compose does here.
- Searching for an answer takes longer the more text there is. With 50,000 passages (vectors of 1,024
  numbers, 12-core desktop) it took 0.6 seconds on SQLite and 0.8 on Postgres, and about 3 seconds for
  eight questions at once. The model needs its own time on top. More than eight questions at once are
  turned away with a clear message.
- Questions stand alone: there are no follow-up questions, and text inside images is not found. A checked
  quote shows where a statement comes from, but a model can still misread it.
- Looking for contradictions compares the 40 closest pairs among the 2,000 newest passages, not everything
  with everything. Pairing that many takes about 5 seconds, during which questions are still answered. "No
  contradictions found" is therefore no proof that there are none.
- History inside a document cannot be thrown away safely while somebody may hold an old offline copy, so
  very old documents stay bigger than their text. Duplicating keeps that history; creating a document
  from exported JSON starts fresh.
