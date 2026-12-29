// Asks for a health check all the time and reports the slowest answer since the last report.
const url = process.argv[2]
let slowest = 0
process.on('message', () => {
  process.send(slowest)
  slowest = 0
})
for (;;) {
  const startedAt = performance.now()
  await fetch(url).then((response) => response.text(), () => {})
  slowest = Math.max(slowest, performance.now() - startedAt)
  await new Promise((resolve) => setTimeout(resolve, 5))
}
