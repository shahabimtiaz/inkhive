import type { Gateway } from './collab/gateway.ts'
import type { ShardPool } from './collab/shard-pool.ts'

/** The few numbers that tell whether documents load quickly and shards stay healthy. */
export class Metrics {
  #loads = 0
  #loadSeconds = 0
  #slowestLoadSeconds = 0
  #crashes = 0

  constructor(pool: ShardPool) {
    pool.on('decoded', ({ durationMs }) => {
      this.#loads++
      this.#loadSeconds += durationMs / 1000
      this.#slowestLoadSeconds = Math.max(this.#slowestLoadSeconds, durationMs / 1000)
    })
    pool.on('shardLost', () => this.#crashes++)
  }

  render(pool: ShardPool, gateway: Gateway): string {
    const lines: string[] = []
    const metric = (name: string, type: 'gauge' | 'counter', help: string, values: [labels: string, value: number][]) => {
      lines.push(`# HELP inkhive_${name} ${help}`, `# TYPE inkhive_${name} ${type}`)
      for (const [labels, value] of values) lines.push(`inkhive_${name}${labels} ${value}`)
    }
    const perShard = (pick: (stats: ShardPool['stats'][number]) => number) =>
      pool.stats.map((stats, index): [string, number] => [`{shard="${index}"}`, pick(stats)])

    metric('connections', 'gauge', 'Open WebSocket connections', [['', gateway.connections]])
    metric('documents_loaded', 'gauge', 'Documents in memory', perShard((stats) => stats.documents))
    metric(
      'shard_event_loop_delay_seconds',
      'gauge',
      'Longest pause of the shard in the last 5 seconds',
      perShard((stats) => stats.eventLoopDelayMs / 1000),
    )
    metric('shard_crashes_total', 'counter', 'Shards that died and were replaced', [['', this.#crashes]])
    metric('document_loads_total', 'counter', 'Documents decoded', [['', this.#loads]])
    metric('document_load_seconds_total', 'counter', 'Time spent decoding documents', [['', this.#loadSeconds]])
    metric('document_load_seconds_max', 'gauge', 'Slowest decode since start', [['', this.#slowestLoadSeconds]])
    const cpu = process.cpuUsage()
    metric('cpu_seconds_total', 'counter', 'CPU time used by all threads', [['', (cpu.user + cpu.system) / 1e6]])
    metric('memory_bytes', 'gauge', 'Resident memory of the process', [['', process.memoryUsage().rss]])
    return lines.join('\n') + '\n'
  }
}
