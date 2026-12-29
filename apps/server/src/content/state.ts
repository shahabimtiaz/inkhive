import * as Y from 'yjs'

/** Packs updates as `[length: uint32 BE][bytes]…`, so nothing has to be decoded to send them. */
export function frameUpdates(updates: Uint8Array[]): Buffer {
  const frame = Buffer.allocUnsafe(updates.reduce((total, update) => total + 4 + update.byteLength, 0))
  let offset = 0
  for (const update of updates) {
    offset = frame.writeUInt32BE(update.byteLength, offset)
    frame.set(update, offset)
    offset += update.byteLength
  }
  return frame
}

/** Applies all updates as one transaction: Yjs then does its expensive cleanup once instead of per update. */
export function applyUpdates(document: Y.Doc, updates: Uint8Array[]): void {
  document.transact(() => {
    for (const update of updates) Y.applyUpdate(document, update)
  })
}

/** A copy that owns its whole buffer, so it can be transferred to another thread without copying again. */
export function transferable(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes)
}
