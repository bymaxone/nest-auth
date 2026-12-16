/**
 * @fileoverview Every row of docs/lint-exceptions.md points at a computed access of that name.
 *
 * The rule `security/detect-object-injection` is off for `src/**`; the document lists each access it
 * would have reported. A row whose line moved or whose access was removed fails here.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const root = new URL('..', import.meta.url)
const rows = readFileSync(new URL('docs/lint-exceptions.md', root), 'utf8')
  .split('\n')
  .map((line) => /^\|\s*`([^`:]+):(\d+)`\s*\|\s*((?:`[^`]+`(?:, )?)+)\s*\|/.exec(line))
  .filter((match) => match !== null)

test('the table has rows', () => {
  assert.ok(rows.length > 0)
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
