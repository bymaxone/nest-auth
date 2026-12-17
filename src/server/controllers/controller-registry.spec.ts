/**
 * @fileoverview Pins that `AUTH_CONTROLLERS` names every controller class the server source
 * declares, so a controller added without being listed fails here instead of being skipped by every
 * gate that walks the list.
 *
 * @layer Test
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { AUTH_CONTROLLERS } from '../bymax-auth.module'

const SERVER_ROOT = join(__dirname, '..')
const EXPORTED_CONTROLLER = /^export class (\w+Controller)\b/gm
const CONTROLLER_DECORATOR = /^@Controller\(/gm

/** The source files under `dir`, specs excluded, as absolute paths. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [path] : []
  })
}

/** The name of every controller class the server source exports, sorted. */
function declaredControllers(): string[] {
  return sourceFiles(SERVER_ROOT)
    .flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(EXPORTED_CONTROLLER)].map((match) => match[1] ?? '')
    )
    .sort()
}

/** How many `@Controller(` decorators the server source applies at the start of a line. */
function decoratedControllerCount(): number {
  return sourceFiles(SERVER_ROOT).reduce(
    (total, file) => total + [...readFileSync(file, 'utf8').matchAll(CONTROLLER_DECORATOR)].length,
    0
  )
}

describe('AUTH_CONTROLLERS', () => {
  // Scenario: a controller class exists in the server source. Expected: the registry lists it.
  it('lists every controller class the server source exports', () => {
    const declared = declaredControllers()

    expect(declared.length).toBeGreaterThan(10)
    expect(declared.filter((name) => !AUTH_CONTROLLERS.some((c) => c.name === name))).toEqual([])
  })

  // Scenario: the registry names a class. Expected: it is one the source declares, so the list
  // holds no stale or duplicated entry.
  it('holds each declared controller once and nothing else', () => {
    expect(AUTH_CONTROLLERS.map((c) => c.name).sort()).toEqual(declaredControllers())
  })

  // Scenario: a controller is declared in a form the class pattern does not read (`export default
  // class`, or a name without the `Controller` suffix). Expected: the decorator count differs from the
  // classes found, so the gate fails instead of skipping that controller.
  it('finds as many controller classes as controller decorators', () => {
    expect(declaredControllers()).toHaveLength(decoratedControllerCount())
  })
})
