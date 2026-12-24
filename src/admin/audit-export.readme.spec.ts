/**
 * @fileoverview The CSV helper the README shows for the audit export: the text of the README block is
 * compiled and run here, so the example a host copies is the one that is tested.
 *
 * @layer Test
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import * as ts from 'typescript'

/** The helper of the README block marked `// csv-cell`, compiled and loaded. */
function loadCsvCell(): (value: string | number | boolean | null) => string {
  const readme = readFileSync(join(__dirname, '../../README.md'), 'utf8')
  const block = /```ts\n\/\/ csv-cell\n([\s\S]*?)\n```/.exec(readme)?.[1]
  if (block === undefined) throw new Error('The README has no csv-cell block.')
  const helper = block.slice(0, block.indexOf('\nconst walk'))
  const compiled = ts.transpileModule(helper.replace('export function', 'function'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 }
  }).outputText
  return new Function(`${compiled}\nreturn csvCell`)() as (
    value: string | number | boolean | null
  ) => string
}

describe('the README CSV helper', () => {
  const csvCell = loadCsvCell()

  it.each([
    ['=', '＝'],
    ['+', '＋'],
    ['-', '－'],
    ['@', '＠'],
    ['tab', '\t'],
    ['carriage return', '\r'],
    ['line feed', '\n']
  ])('should prefix a cell that starts with %s', (_name, lead) => {
    expect(csvCell(`${lead}cmd`)).toBe(`"'${lead}cmd"`)
  })

  it.each(['=', '+', '-', '@'])('should prefix the ASCII %s', (lead) => {
    expect(csvCell(`${lead}1+1`)).toBe(`"'${lead}1+1"`)
  })

  it('should double an embedded quote and quote every cell', () => {
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"')
  })

  it('should leave a plain value unprefixed, and a null empty', () => {
    expect(csvCell('Ana')).toBe('"Ana"')
    expect(csvCell(null)).toBe('""')
    expect(csvCell(42)).toBe('"42"')
    expect(csvCell(false)).toBe('"false"')
  })

  it('should not prefix a formula character that is not the first one', () => {
    expect(csvCell('a=b')).toBe('"a=b"')
  })
})
