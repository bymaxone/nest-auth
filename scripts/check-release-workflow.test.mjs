/**
 * Tests that the release workflow still runs everything `prepublishOnly` runs.
 *
 * The release gates are split over the jobs `static`, `test` and `build`, and `publish` needs all three. The
 * split is only safe while no command of `prepublishOnly` is left out of every job and `publish` waits for
 * every job. This file reads `.github/workflows/release.yml` and `package.json` as text (no YAML parser is a
 * dependency) and reports each way that stops being true; it then proves, on edited copies, that it does.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const workflow = readFileSync(join(root, '.github/workflows/release.yml'), 'utf8')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

const GATE_JOBS = ['static', 'test', 'build']

/** The jobs of a workflow as `{ name: { text, needs, timeout } }`, read from the two-space-indented keys. */
function jobsOf(text) {
  const body = text.slice(text.indexOf('\njobs:\n') + 1)
  const parts = body.split(/^ {2}([a-z][\w-]*):\n/m)
  const jobs = {}
  for (let i = 1; i < parts.length; i += 2) {
    const block = parts[i + 1]
    const needs = /^ {4}needs: *(.+)$/m.exec(block)?.[1]
    jobs[parts[i]] = {
      text: block,
      needs:
        needs === undefined
          ? []
          : needs
              .replace(/[[\]]/g, '')
              .split(',')
              .map((n) => n.trim()),
      timeout: Number(/^ {4}timeout-minutes: *(\d+)/m.exec(block)?.[1])
    }
  }
  return jobs
}

/** The lines of a job that run something: no comment, and no `name:` label that merely says "pnpm". */
const commandLines = (text) =>
  text.split('\n').filter((l) => !/^\s*#/.test(l) && !/^\s*(-\s*)?name:/.test(l))

/** A command line without its YAML dressing: `- run: pnpm lint` and a bare `pnpm lint` both read `pnpm lint`. */
const bare = (line) =>
  line
    .trim()
    .replace(/^-\s+/, '')
    .replace(/^run:\s*/, '')
    .trim()

/** Whether a job holds `command` as a whole command line, not as part of `a || true` or `echo a`. */
const runs = (text, command) => commandLines(text).some((l) => bare(l) === command)

/** Whether a line switches a job or a step on or off, or lets it fail without failing the release. */
const isSwitch = (line) => /^\s*(-\s+)?(if|continue-on-error):/.test(line)

/** Every way the workflow text parts from the contract; an empty list is a workflow that holds it. */
export function problems(text, prepublishOnly) {
  const out = []
  const jobs = jobsOf(text)
  const wanted = prepublishOnly.split('&&').map((c) => c.trim())
  for (const command of wanted) {
    const script = /^pnpm ([a-z][\w:-]*)$/.exec(command)?.[1]
    if (script === undefined)
      out.push(`prepublishOnly has a command this check cannot read: ${command}`)
    else if (!GATE_JOBS.some((j) => runs(jobs[j]?.text ?? '', command)))
      out.push(`no gate job runs "pnpm ${script}" as a whole command, which prepublishOnly runs`)
  }
  for (const [name, job] of Object.entries(jobs)) {
    for (const line of commandLines(job.text).filter(isSwitch)) {
      out.push(`the job ${name} has "${line.trim()}": a gate or a job must not be switchable`)
    }
  }
  for (const job of GATE_JOBS) if (jobs[job] === undefined) out.push(`the job ${job} is missing`)
  const needs = jobs.publish?.needs ?? []
  for (const job of Object.keys(jobs)) {
    if (job !== 'publish' && !needs.includes(job)) out.push(`publish does not need the job ${job}`)
  }
  for (const [name, job] of Object.entries(jobs)) {
    if (!(job.timeout > 0)) out.push(`the job ${name} has no timeout-minutes`)
  }
  if (!runs(jobs.build?.text ?? '', 'node scripts/check-api-surface.mjs')) {
    out.push('the build job does not run check-api-surface, which is outside prepublishOnly')
  }
  for (const [name, job] of Object.entries(jobs)) {
    const packs = commandLines(job.text).some((l) => /npm pack\b/.test(l))
    if (packs && name !== 'build') out.push(`the job ${name} packs, and only build may`)
  }
  if (!commandLines(jobs.build?.text ?? '').some((l) => /npm pack\b/.test(l))) {
    out.push('the build job does not pack')
  }
  return out
}

test('the release workflow runs every command of prepublishOnly and publish waits for every job', () => {
  assert.deepEqual(problems(workflow, pkg.scripts.prepublishOnly), [])
})

test('a command of prepublishOnly that no gate job runs is reported', () => {
  const edited = workflow.replace('run: pnpm check:runtime\n', 'run: echo skipped\n')
  assert.match(problems(edited, pkg.scripts.prepublishOnly).join('\n'), /pnpm check:runtime/)
  assert.match(
    problems(workflow, `${pkg.scripts.prepublishOnly} && pnpm extra-gate`).join('\n'),
    /pnpm extra-gate/
  )
})

test('a publish job that stops needing a gate job is reported', () => {
  for (const job of GATE_JOBS) {
    const kept = GATE_JOBS.filter((j) => j !== job).join(', ')
    const edited = workflow.replace('needs: [static, test, build]', `needs: [${kept}]`)
    assert.notEqual(edited, workflow)
    assert.match(
      problems(edited, pkg.scripts.prepublishOnly).join('\n'),
      new RegExp(`does not need the job ${job}`)
    )
  }
})

test('a gate job without a time limit, or a second job that packs, is reported', () => {
  const noLimit = workflow.replace('timeout-minutes: 35\n', '')
  assert.match(problems(noLimit, pkg.scripts.prepublishOnly).join('\n'), /job test has no timeout/)
  const packsTwice = workflow.replace('run: pnpm test:cov:all', 'run: npm pack --ignore-scripts')
  assert.match(problems(packsTwice, pkg.scripts.prepublishOnly).join('\n'), /job test packs/)
})

test('the api-surface gate stays in the build job', () => {
  const edited = workflow.replace('node scripts/check-api-surface.mjs', 'true')
  assert.match(problems(edited, pkg.scripts.prepublishOnly).join('\n'), /check-api-surface/)
})

test('a gate that is switched off or reduced to a part of a command is reported', () => {
  const base = pkg.scripts.prepublishOnly
  const lint = 'run: pnpm lint\n'
  assert.ok(workflow.includes(lint))
  const edits = [
    ['an or-true after a gate', lint, 'run: pnpm lint || true\n', /pnpm lint" as a whole command/],
    ['a gate that is only echoed', lint, 'run: echo pnpm lint\n', /pnpm lint" as a whole command/],
    [
      'an if on a step',
      '      - name: Lint\n',
      "      - name: Lint\n        if: github.ref == 'x'\n",
      /job static has "if:/
    ],
    [
      'continue-on-error on a step',
      '      - name: Lint\n',
      '      - name: Lint\n        continue-on-error: true\n',
      /continue-on-error/
    ],
    [
      'an if: always() on publish',
      'needs: [static, test, build]\n',
      'needs: [static, test, build]\n    if: always()\n',
      /job publish has "if: always\(\)"/
    ],
    [
      'continue-on-error on a job',
      'timeout-minutes: 35\n',
      'timeout-minutes: 35\n    continue-on-error: true\n',
      /job test has "continue-on-error/
    ]
  ]
  for (const [label, from, to, expected] of edits) {
    assert.ok(workflow.includes(from), label)
    assert.match(problems(workflow.replace(from, to), base).join('\n'), expected, label)
  }
})

test('the api-surface gate is read from a command line, not from a comment', () => {
  const edited = workflow.replace(
    'run: node scripts/check-api-surface.mjs',
    'run: echo node scripts/check-api-surface.mjs'
  )
  assert.notEqual(edited, workflow)
  assert.match(problems(edited, pkg.scripts.prepublishOnly).join('\n'), /check-api-surface/)
})
