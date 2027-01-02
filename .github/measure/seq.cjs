'use strict'
// Jest test sequencer for Stryker runs: after the dry run has recorded which test
// names each spec file holds, a run that filters by test name loads only the spec
// files that hold a matching name. Every other case keeps the full list.
const fs = require('node:fs')
const path = require('node:path')
const fromPkg = (from, name) => path.dirname(require.resolve(name + '/package.json', { paths: [from] }))
const core = fromPkg(fromPkg(process.cwd(), 'jest'), '@jest/core')
const Sequencer = require(require.resolve('@jest/test-sequencer', { paths: [core] })).default

const ACTIVE_MUTANT_ENV = '__STRYKER_ACTIVE_MUTANT__'
const mapPath = () => process.env.SEQ_MAP || path.join(process.cwd(), '.covering-files-map.json')

function readMap(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

/** Atomic replace: two runners may read the map while a writer replaces it. */
function writeMapAtomically(file, map) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(map))
  fs.renameSync(tmp, file)
}

/** Files to run for `pattern` (same RegExp and flags as jest-circus), or all of them. */
function selectFiles(tests, pattern, map) {
  if (!pattern || !map) return tests
  let re
  try {
    re = new RegExp(pattern, 'i')
  } catch {
    return tests
  }
  const kept = tests.filter((t) => {
    const names = map[t.path]
    return !Array.isArray(names) || names.some((n) => re.test(n))
  })
  return kept.length === 0 ? tests : kept
}

/** Only an unfiltered run with no mutant activated describes the whole suite. */
function mayRecord(pattern, env) {
  return !pattern && !env[ACTIVE_MUTANT_ENV]
}

class CoveringFilesSequencer extends Sequencer {
  constructor(options) {
    super(options)
    this.globalConfig = options.globalConfig
  }

  sort(tests) {
    const sorted = super.sort(tests)
    return selectFiles(sorted, this.globalConfig.testNamePattern, readMap(mapPath()))
  }

  cacheResults(tests, results) {
    super.cacheResults(tests, results)
    if (!mayRecord(this.globalConfig.testNamePattern, process.env)) return
    const file = mapPath()
    const known = readMap(file) || {}
    for (const r of results.testResults) {
      if (r.testResults.length > 0 && !r.testExecError) known[r.testFilePath] = r.testResults.map((a) => a.fullName)
    }
    writeMapAtomically(file, known)
  }
}

module.exports = CoveringFilesSequencer
module.exports.selectFiles = selectFiles
module.exports.mayRecord = mayRecord
module.exports.readMap = readMap
module.exports.writeMapAtomically = writeMapAtomically
