/** Worker files are `.ts` when running from source and `.js` in the build. */
export function workerUrl(path: string): URL {
  const extension = import.meta.url.endsWith('.ts') ? '.ts' : '.js'
  return new URL(path + extension, import.meta.url)
}
