// Summarises one measurement job: wall time, dry run, peak memory, memory restarts, status counts, every Timeout.
// Usage: node summarize.mjs <name> <shard> <reports-dir>
import { readFileSync, existsSync, writeFileSync } from 'node:fs'

const [name, shard, dir] = process.argv.slice(2)
const text = (f) => (existsSync(f) ? readFileSync(f, 'utf8') : '')
const log = text(`${dir}/shard-${shard}.log`).replace(/\x1b\[[0-9;]*m/g, '')
const timing = text(`${dir}/shard-${shard}.timing`)
const resources = text(`${dir}/shard-${shard}.resources`)

const wall = Number(/wall=([0-9.]+)/.exec(timing)?.[1] ?? NaN)
const dry = /Initial test run succeeded\.[^\n]*/.exec(log)?.[0] ?? 'no dry run line'
const restarts = (log.match(/RetryRejectedDecorator Test runner process \[\d+\] ran out of memory/g) ?? []).length
let peak = 0
for (const m of resources.matchAll(/rss_mib=(\d+)/g)) peak = Math.max(peak, Number(m[1]))

const counts = {}
const timeouts = []
const reportFile = `${dir}/mutation/shard-${shard}.json`
if (existsSync(reportFile)) {
  const report = JSON.parse(readFileSync(reportFile, 'utf8'))
  for (const [file, data] of Object.entries(report.files ?? {})) {
    for (const mutant of data.mutants ?? []) {
      counts[mutant.status] = (counts[mutant.status] ?? 0) + 1
      if (mutant.status === 'Timeout') {
        timeouts.push(`${file}:${mutant.location?.start?.line} ${mutant.mutatorName} duration=${mutant.duration ?? 'n/a'}`)
      }
    }
  }
}

const result = { name, shard, wallSeconds: wall, dryRun: dry, peakRssMib: peak, memoryRestarts: restarts, counts, timeouts }
writeFileSync(`${dir}/measure-${name}.json`, JSON.stringify(result, null, 2))
const lines = [
  `### ${name} (shard ${shard})`,
  `- wall: ${Number.isNaN(wall) ? 'n/a' : `${(wall / 60).toFixed(1)} min`}`,
  `- ${dry}`,
  `- peak RSS (all processes): ${peak} MiB`,
  `- memory restarts: ${restarts}`,
  `- statuses: ${JSON.stringify(counts)}`,
  `- timeouts (${timeouts.length}):`,
  ...timeouts.map((t) => `  - ${t}`)
]
console.log(lines.join('\n'))
