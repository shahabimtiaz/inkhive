export class TruncatedStateError extends Error {
  constructor() {
    super('The document arrived incomplete.')
    this.name = 'TruncatedStateError'
  }
}

/** Splits `[uint32 big endian length][bytes]…` into the Yjs updates it carries. */
export const decodeStateFrames = (bytes: Uint8Array): Uint8Array[] => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const frames: Uint8Array[] = []
  let offset = 0
  while (offset < bytes.byteLength) {
    if (offset + 4 > bytes.byteLength) throw new TruncatedStateError()
    const start = offset + 4
    const end = start + view.getUint32(offset)
    if (end > bytes.byteLength) throw new TruncatedStateError()
    frames.push(bytes.subarray(start, end))
    offset = end
  }
  return frames
}
