import v8 from 'node:v8'
import vm from 'node:vm'

/** Measured with worn documents. Plain ones need a third of it. */
const HEAP_PER_STORED_BYTE = 11
const USABLE_SHARE = 0.9
const COLLECT_INTERVAL_MS = 5000

v8.setFlagsFromString('--expose-gc')
const collectGarbage = vm.runInNewContext('gc') as () => void
let collectedAt = -Infinity

/** Whether a document with this many stored bytes fits into the memory limit of this thread. */
export function hasRoomFor(storedBytes: number, limitBytes: number): boolean {
  const fits = () => v8.getHeapStatistics().used_heap_size + storedBytes * HEAP_PER_STORED_BYTE <= limitBytes * USABLE_SHARE
  if (fits()) return true
  // Much of it may be garbage. Collecting that takes a moment, so clients that keep trying cannot cause it every time.
  if (performance.now() - collectedAt < COLLECT_INTERVAL_MS) return false
  collectGarbage()
  collectedAt = performance.now()
  return fits()
}
