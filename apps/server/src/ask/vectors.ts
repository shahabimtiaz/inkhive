/** A direction in "meaning space", one byte per dimension. That is a quarter of the space for nearly the same ranking. */
export function packVector(values: number[]): Uint8Array {
  const largest = values.reduce((max, value) => Math.max(max, Math.abs(value)), 0)
  const packed = Int8Array.from(values, (value) => (largest === 0 ? 0 : Math.round((value / largest) * 127)))
  return new Uint8Array(packed.buffer)
}

/** 1 for the same direction, 0 for nothing in common. */
export function similarity(a: Uint8Array, b: Uint8Array): number {
  if (a.byteLength !== b.byteLength) return 0
  const left = new Int8Array(a.buffer, a.byteOffset, a.byteLength)
  const right = new Int8Array(b.buffer, b.byteOffset, b.byteLength)
  let dot = 0
  let leftSquares = 0
  let rightSquares = 0
  for (let index = 0; index < left.length; index++) {
    const x = left[index]!
    const y = right[index]!
    // Whole numbers of 32 bits are faster, and even 100,000 dimensions fit into them.
    dot = (dot + x * y) | 0
    leftSquares = (leftSquares + x * x) | 0
    rightSquares = (rightSquares + y * y) | 0
  }
  return dot === 0 ? 0 : dot / Math.sqrt(leftSquares * rightSquares)
}
