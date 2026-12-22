/**
 * @fileoverview Every row of docs/lint-exceptions.md points at a computed access of that name.
 *
 * The rule `security/detect-object-injection` is off for `src/**`; the document lists each access it
 * would have reported. A row whose line moved or whose access was removed fails here, and so does an
 * access the rule reports with the rule switched on that has no row.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ESLint } from 'eslint'
import security from 'eslint-plugin-security'

const root = new URL('..', import.meta.url)
const rows = readFileSync(new URL('docs/lint-exceptions.md', root), 'utf8')
  .split('\n')
  .map((line) => /^\|\s*`([^`:]+):(\d+)`\s*\|\s*((?:`[^`]+`(?:, )?)+)\s*\|/.exec(line))
  .filter((match) => match !== null)

test('the table has rows', () => {
  assert.ok(rows.length > 0)
})

test('no row repeats a file, a line and a name', () => {
  const seen = new Set()
  const repeated = []
  for (const [, file, line, cell] of rows) {
    for (const [, name] of cell.matchAll(/`([^`]+)`/g)) {
      const key = `${file}:${line} ${name}`
      if (seen.has(key)) repeated.push(key)
      seen.add(key)
    }
  }
  assert.deepEqual(repeated, [])
})

for (const [, file, line, cell] of rows) {
  const names = [...cell.matchAll(/`([^`]+)`/g)].map((match) => match[1])
  test(`${file}:${line} indexes with ${names.join(', ')}`, () => {
    const text = readFileSync(new URL(`src/${file}`, root), 'utf8').split('\n')[Number(line) - 1]
    for (const name of names) {
      assert.ok(text !== undefined && text.includes(`[${name}]`), `no [${name}] on that line`)
    }
  })
}

test('the rule, switched on, reports exactly the lines the table lists', async () => {
  const eslint = new ESLint({
    cwd: new URL('.', root).pathname,
    overrideConfig: [
      {
        files: ['src/**/*.ts', 'src/**/*.tsx'],
        ignores: ['**/*.spec.ts', '**/*.spec.tsx', 'src/testing/__tests__/**'],
        plugins: { security },
        rules: { 'security/detect-object-injection': 'warn' }
      }
    ]
  })
  const results = await eslint.lintFiles(['src'])
  const reported = new Set()
  for (const { filePath, messages } of results) {
    for (const { ruleId, line } of messages) {
      if (ruleId === 'security/detect-object-injection') {
        reported.add(`${filePath.slice(new URL('src/', root).pathname.length)}:${line}`)
      }
    }
  }
  const listed = new Set(rows.map(([, file, line]) => `${file}:${line}`))
  const unlisted = [...reported].filter((key) => !listed.has(key)).sort()
  const stale = [...listed].filter((key) => !reported.has(key)).sort()
  assert.deepEqual({ unlisted, stale }, { unlisted: [], stale: [] })
})
