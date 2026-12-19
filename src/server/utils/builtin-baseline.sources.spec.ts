/**
 * @fileoverview The list of built-ins the library baselines is exactly what the sources use: every function of a namespace
 * (`Object.keys`, `Reflect.get`), every function or accessor read or called on an instance (`some`, `has`, `set`, `size`,
 * `origin`) and every global binding the sources name is on the list, or is exempt with its reason, and nothing else is on it.
 * A source that starts calling another one fails here and not in a process that was refused, and a polyfill of a function no
 * source uses never makes the guard refuse.
 *
 * The sources are read as syntax, not as text: a name in a comment or in a string is not a call.
 *
 * @layer Test
 */

import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

import ts from 'typescript'

import {
  BASELINED_DEPENDENCIES,
  BASELINED_GLOBALS,
  BASELINED_HOLDERS,
  BASELINED_ITERATORS,
  BASELINED_PROTOTYPES,
  BASELINED_STATICS
} from './builtin-baseline'
import * as contracts from './repository-contracts'

/** The globals the sources may name without the library comparing them, each with the reason. */
const EXEMPT: Record<string, string> = {
  Promise:
    'its `resolve` and `reject` wrap a hook that is not waited for and decide nothing; `all`, `race`, `allSettled` and `any` are refused by no-promise-statics.sources.spec.ts, and its `constructor` is baselined',
  Date: 'the clock source (the binding, Date.now, Date.parse) is what the test doubles of a host replace; the methods of a date, which decide expiry, are compared',
  AbortSignal: 'bounds how long a request to another service may wait, and decides nothing',
  Intl: 'only validates a locale tag, decides nothing, and a fake clock replaces it together with Date',
  setTimeout: 'schedules, decides nothing, and fake timers replace it',
  clearTimeout: 'schedules, decides nothing, and fake timers replace it',
  setInterval: 'schedules, decides nothing, and fake timers replace it',
  clearInterval: 'schedules, decides nothing, and fake timers replace it',
  setImmediate: 'schedules, decides nothing, and fake timers replace it',
  queueMicrotask: 'schedules, decides nothing',
  globalThis: 'the object the bindings are read from'
}

/**
 * Members of a repository contract whose name is also a member of a built-in. The scan reads property names, so a call of the
 * port (`audit.append(event)`) is indistinguishable from `URLSearchParams.prototype.append`; the baseline compares only what the
 * sources really call, and a built-in no source calls must stay off it, because a host that patches it would be refused for
 * nothing. A name here is skipped by the scan, on any receiver, and must be a member of a contract: `portMembersOutsideContracts`
 * holds the list to that, so it never becomes a general exemption.
 */
const PORT_MEMBERS = ['append']

/** The members of every repository contract the library declares, read from the real objects. */
function contractMembers(): Set<string> {
  return new Set(
    Object.entries(contracts)
      .filter(([name]) => name.endsWith('_CONTRACT'))
      .flatMap(([, contract]) => Object.keys(contract as object))
  )
}

/** The names of `list` that no repository contract has as a member. */
function portMembersOutsideContracts(list: readonly string[]): string[] {
  const members = contractMembers()
  return list.filter((name) => !members.has(name))
}

/** The modules that take the copies at load, which is what makes them safe; they name the built-ins by definition. */
const CAPTURING = [
  'utils/captured-builtins.ts',
  'crypto/captured-crypto.ts',
  'utils/builtin-baseline.ts'
]

/** Global names that are namespaces or constructors, found on the runtime, plus the lowercase functions the sources use. */
const LOWER = ['parseInt', 'parseFloat', 'isNaN', 'isFinite', 'structuredClone', 'queueMicrotask']
const RUNTIME = Reflect.ownKeys(globalThis)
  .filter((key): key is string => typeof key === 'string')
  .filter((key) => /^[A-Z]/.test(key) || LOWER.includes(key))
  .filter((key) =>
    ['function', 'object'].includes(typeof (globalThis as Record<string, unknown>)[key])
  )

/** The `.ts` sources of the server that are not tests (the helpers of the specs under `__tests__` are not sources). */
function sourceFiles(dir = join(__dirname, '..')): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const name = entry.name
    const path = join(dir, name)
    if (entry.isDirectory()) return name === '__tests__' ? [] : sourceFiles(path)
    return /\.ts$/.test(name) && !/\.(spec|test)\.ts$/.test(name) ? [path] : []
  })
}

/** Whether `node` names a value, not a property key, a declaration or a type. */
function isValueReference(node: ts.Identifier): boolean {
  const parent = node.parent
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return false
  if (ts.isTypeReferenceNode(parent) || ts.isExpressionWithTypeArguments(parent)) return false
  if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent) || ts.isImportClause(parent))
    return false
  if (
    (ts.isPropertyAssignment(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isBindingElement(parent) ||
      ts.isVariableDeclaration(parent) ||
      ts.isParameter(parent) ||
      ts.isFunctionDeclaration(parent) ||
      ts.isClassDeclaration(parent) ||
      ts.isInterfaceDeclaration(parent) ||
      ts.isTypeAliasDeclaration(parent) ||
      ts.isEnumDeclaration(parent) ||
      ts.isTypeParameterDeclaration(parent)) &&
    parent.name === node
  )
    return false
  return true
}

/** What a source uses, as the three maps the checks read. */
interface Usage {
  globals: Map<string, string>
  members: Map<string, string>
  names: Map<string, string>
}

/** Whether `node` is the call of a mutant switch that a mutation run adds, `stryMutAct_9fa48("12")`. */
function isMutantSwitch(node: ts.Expression): boolean {
  return (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text.startsWith('stryMutAct_')
  )
}

/**
 * Records what the code of `text` uses into `into`. A mutation run rewrites the sources the specs read: each mutant is a branch
 * of a switch whose last branch is the original code, and the instrumentation adds functions of its own. Only the original code
 * is read, so the mutants it adds (`endsWith` for `startsWith`, `every` for `some`) are not taken for what the library uses.
 */
function scan(text: string, path: string, into: Usage): void {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
  const visit = (node: ts.Node): void => {
    if (ts.isFunctionDeclaration(node) && node.name?.text.startsWith('stry') === true) return
    if (ts.isConditionalExpression(node) && isMutantSwitch(node.condition))
      return visit(node.whenFalse)
    if (ts.isIfStatement(node) && isMutantSwitch(node.expression)) {
      if (node.elseStatement !== undefined) visit(node.elseStatement)
      return
    }
    if (ts.isIdentifier(node) && RUNTIME.includes(node.text) && isValueReference(node))
      into.globals.set(node.text, path)
    if (ts.isPropertyAccessExpression(node)) {
      const target = node.expression
      if (ts.isIdentifier(target) && RUNTIME.includes(target.text))
        into.members.set(`${target.text}.${node.name.text}`, path)
      else into.names.set(node.name.text, path)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
}

/** What the sources use: the globals named as values, the `Namespace.member` accesses and every other property name. */
/** The packages whose code is not read: the type declarations, Nest itself, and `semver`, which only gates the asymmetric algorithms. */
const NOT_READ =
  /^(semver|@types\/node|undici-types|@nestjs\/common|@nestjs\/core|@nestjs\/jwt|reflect-metadata|rxjs)$/

/** The functions the JWT chain reads that decide nothing, each with the reason; every other function it reads is compared. */
const EXEMPT_READS: Record<string, string> = {
  'Date.now': 'the clock source, which the test doubles of a host replace',
  'Date.parse': 'the clock source, which the test doubles of a host replace',
  'Promise.resolve': 'a decision never depends on it',
  'Promise.all': 'a decision never depends on it',
  'Promise.race': 'a decision never depends on it',
  'Promise.reject': 'a decision never depends on it',
  'Error.call': 'builds the message of an error, decides nothing',
  'Reflect.decorate': 'runs once, when a class is defined, and decides nothing afterwards',
  'Reflect.metadata': 'runs once, when a class is defined, and decides nothing afterwards',
  'Error.captureStackTrace': 'gives an error its stack, decides nothing'
}

/** The directory of `@nestjs/jwt`, found from its entry: its `exports` do not name its `package.json`. */
function jwtDirectory(): string {
  return dirname(dirname(createRequire(__filename).resolve('@nestjs/jwt')))
}

/** The directories of the installed packages the verification and the signature are made through, resolved from `@nestjs/jwt`. */
function chainPackages(): string[] {
  const found = new Set<string>()
  const visit = (directory: string): void => {
    if (found.has(directory)) return
    found.add(directory)
    const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
    }
    for (const name of Object.keys(manifest.dependencies ?? {})) {
      if (NOT_READ.test(name)) continue
      const resolved = createRequire(join(directory, 'package.json')).resolve(
        `${name}/package.json`
      )
      visit(dirname(resolved))
    }
  }
  const jwt = jwtDirectory()
  const manifest = JSON.parse(readFileSync(join(jwt, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>
  }
  for (const name of Object.keys(manifest.dependencies ?? {}))
    if (!NOT_READ.test(name))
      visit(dirname(createRequire(join(jwt, 'package.json')).resolve(`${name}/package.json`)))
  return [...found]
}

/** The `.js` files of a package (or the one service file of `@nestjs/jwt`), without its tests and its nested packages. */
function jsFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory())
      return ['node_modules', 'test', 'tests', 'docs', '__tests__', 'types'].includes(entry.name)
        ? []
        : jsFiles(path)
    return /\.js$/.test(entry.name) && !/\.d\.js$/.test(entry.name) ? [path] : []
  })
}

/** What the sources use, and what the JWT chain they call into reads: the built-ins the baseline must hold. */
function usage(): Usage {
  const found: Usage = { globals: new Map(), members: new Map(), names: new Map() }
  for (const path of sourceFiles()) {
    if (CAPTURING.some((file) => path.endsWith(file))) continue
    scan(readFileSync(path, 'utf8'), path, found)
  }
  for (const directory of chainPackages())
    for (const path of jsFiles(directory)) scan(readFileSync(path, 'utf8'), path, found)
  const jwtService = join(jwtDirectory(), 'dist', 'jwt.service.js')
  scan(readFileSync(jwtService, 'utf8'), jwtService, found)
  for (const access of Object.keys(EXEMPT_READS)) found.members.delete(access)
  for (const name of PORT_MEMBERS) found.names.delete(name)
  return found
}

/** The functions and accessors the sources use, found on each prototype of the baseline, as the module lists them. */
function expectedOn(holder: object, names: Map<string, string>): string[] {
  return Reflect.ownKeys(holder)
    .filter(
      (key): key is string => typeof key === 'string' && key !== 'constructor' && names.has(key)
    )
    .filter((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(holder, key)
      return (
        descriptor !== undefined &&
        (descriptor.configurable === true || descriptor.writable === true) &&
        (typeof descriptor.value === 'function' || typeof descriptor.get === 'function')
      )
    })
}

describe('the list of built-ins the library baselines, against the sources', () => {
  const { globals, members, names } = usage()

  // Scenario: every global the sources name as a value. Expected: each is a baselined binding or exempt, and `JSON` is neither.
  // Why: a binding the sources call and the library does not compare is one a replacement can answer for unseen, and `JSON` is
  // captured, so a source that names it directly reads the live one.
  it('lists every global binding the sources name, or exempts it with a reason', () => {
    const unlisted = [...globals.keys()].filter(
      (name) => !(BASELINED_GLOBALS as readonly string[]).includes(name) && !(name in EXEMPT)
    )

    expect(unlisted).toEqual([])
  })

  // Scenario: every `Namespace.member` the sources access where the member is a function of that namespace. Expected: it is in
  // the list of that namespace. Why: `Object.keys` is a call; the list is what the guard compares.
  it('lists every function of a namespace the sources call', () => {
    const unlisted = [...members.keys()].filter((access) => {
      const [namespace = '', member = ''] = access.split('.')
      if (namespace in EXEMPT || member === 'prototype') return false
      const holder = (globalThis as Record<string, unknown>)[namespace] as Record<string, unknown>
      if (typeof holder[member] !== 'function') return false
      const listed = (BASELINED_STATICS as Record<string, readonly string[]>)[namespace] ?? []
      return !listed.includes(member)
    })

    expect(unlisted).toEqual([])
  })

  // Scenario: each name on the list of a namespace. Expected: the sources still use it. Why: a list that keeps names nothing
  // calls any more costs a comparison on every entry for no decision, and refuses a process for a patch nothing depends on.
  it('keeps no namespace function that no source calls', () => {
    const stale = Object.entries(BASELINED_STATICS).flatMap(([namespace, list]) =>
      list
        .filter((member) => !members.has(`${namespace}.${member}`))
        .map((member) => `${namespace}.${member}`)
    )

    expect(stale).toEqual([])
  })

  // Scenario: every prototype of the baseline, the functions and accessors the sources call or read by name, found on it.
  // Expected: the list of that prototype holds exactly those, none missing and none more. Why: a function the sources call and
  // the list lacks is one a replacement can answer for unseen; one the list has and nothing calls is a false refusal.
  it.each(Object.keys(BASELINED_PROTOTYPES))('lists exactly what the sources use of %s', (name) => {
    const holder = BASELINED_HOLDERS[name] as object
    const listed = [
      ...((BASELINED_PROTOTYPES as Record<string, readonly string[]>)[name] ?? [])
    ].sort()

    expect(listed).toEqual(expectedOn(holder, names).sort())
  })

  // Scenario: every prototype that the sources use and the list has no entry for. Expected: the sources use nothing of it.
  // Why: the other half of the check above, for a prototype the list does not name at all.
  it('has no prototype the sources use a function of that the list leaves out', () => {
    const left = Object.entries(BASELINED_HOLDERS)
      .filter(
        ([name]) =>
          !(name in BASELINED_PROTOTYPES) &&
          !(name in BASELINED_ITERATORS) &&
          !(name in BASELINED_DEPENDENCIES)
      )
      .flatMap(([name, holder]) => expectedOn(holder, names).map((key) => `${name}.${key}`))

    expect(left).toEqual([])
  })

  // Scenario: the exemptions. Expected: none is also baselined, and each has a reason. Why: an exemption is a decision.
  it('exempts no baselined binding, and says why for each exemption', () => {
    for (const [name, reason] of Object.entries(EXEMPT)) {
      expect((BASELINED_GLOBALS as readonly string[]).includes(name)).toBe(false)
      expect(reason.length).toBeGreaterThan(10)
    }
  })

  // Scenario: every name the scan skips as a member of a port. Expected: each is a member of a repository contract, and a name
  // that is not (`foo`) is reported. Why: the skip is for the call of a port only; a list a name can join without a contract
  // behind it would hide a built-in the sources really call.
  it('skips only the names a repository contract has as a member', () => {
    expect(portMembersOutsideContracts(PORT_MEMBERS)).toEqual([])
    expect(portMembersOutsideContracts(['append', 'foo'])).toEqual(['foo'])
  })

  // Scenario: the audit port's `append` is called by a source. Expected: it is not read as a use of a built-in. Why: the baseline
  // must not hold `URLSearchParams.prototype.append`, which no source calls.
  it('does not count the call of a port member as the use of a built-in', () => {
    expect(names.has('append')).toBe(false)
  })

  // Scenario: a source as a mutation run rewrites it: the call behind a chain of mutant switches whose last branch is the original,
  // a block inside a switch of its own, and the instrumentation functions. Expected: only the original code is read, so `startsWith`
  // is used and the `endsWith` and `every` that are mutants of it are not. Why: the same specs run under the mutation run and
  // must find the same list.
  it('reads the original code of a source that a mutation run rewrote', () => {
    const found: Usage = { globals: new Map(), members: new Map(), names: new Map() }
    const instrumented = [
      'function stryNS_9fa48() { return globalThis.Function }',
      'export function f(a: string, b: string[]): boolean {',
      '  if (stryMutAct_9fa48("1")) {} else {',
      '    stryCov_9fa48("2")',
      '    return stryMutAct_9fa48("3") ? a.endsWith("x") : stryMutAct_9fa48("4") ? b.every(Boolean) : (stryCov_9fa48("5"), a.startsWith("x"))',
      '  }',
      '}'
    ].join('\n')

    scan(instrumented, 'fixture.ts', found)

    expect([...found.names.keys()].sort()).toEqual(['startsWith'])
    expect(found.globals.has('Function')).toBe(false)
  })

  // Scenario: the installed `jsonwebtoken`, `jws` and `jwa`, read as syntax for what they take from `crypto`
  // (`crypto.timingSafeEqual`, `require('crypto')` destructured). Expected: every function they read is on the list of the
  // module's functions, and the list holds nothing they do not read (`constants`, which is data, is the one name left out).
  // Why: `jwa` calls `crypto.timingSafeEqual` and `crypto.createHmac` inside `verify`, so a replaced one verifies a forged
  // token, and a library that starts reading another one must fail here.
  it('lists exactly the functions the JWT libraries read from node:crypto', () => {
    const read = jwtLibraryCryptoReads()
    const listed = [...BASELINED_DEPENDENCIES['node:crypto']].sort()

    expect(listed).toEqual(read.filter((name) => name !== 'constants').sort())
  })

  // Scenario: `Reflector`, read as syntax for what it takes from `Reflect`. Expected: only the functions the list names. Why:
  // `Reflector.get` and `getAllAndOverride` read `Reflect.getMetadata` at each call, and `@Public()`, `@SkipMfa()` and `@Roles()`
  // are answered through it, so a replaced one would answer them for every route.
  it('lists exactly the functions of Reflect that Reflector reads', () => {
    const file = require.resolve('@nestjs/core/services/reflector.service.js')
    const found = new Set<string>()
    const source = ts.createSourceFile(
      file,
      readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true
    )
    const visit = (node: ts.Node): void => {
      if (
        ts.isPropertyAccessExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'Reflect'
      )
        found.add(node.name.text)
      ts.forEachChild(node, visit)
    }
    visit(source)

    expect([...BASELINED_DEPENDENCIES.Reflect].sort()).toEqual([...found].sort())
  })

  // Scenario: the methods the sources call on a `JwtService` and on a `Reflector`, found by the name of the receiver. Expected:
  // exactly the methods the lists of `JwtService.prototype` and `Reflector.prototype` hold. Why: a method the sources call and
  // the list lacks is one a replacement can answer for, and one the list holds that nothing calls is a false refusal.
  it.each([
    ['jwtService', 'JwtService.prototype'],
    ['reflector', 'Reflector.prototype']
  ] as const)('lists exactly the methods the sources call on %s', (receiver, holder) => {
    const called = new Set<string>()
    for (const path of sourceFiles()) {
      if (CAPTURING.some((file) => path.endsWith(file))) continue
      const file = ts.createSourceFile(
        path,
        readFileSync(path, 'utf8'),
        ts.ScriptTarget.Latest,
        true
      )
      const visit = (node: ts.Node): void => {
        if (ts.isFunctionDeclaration(node) && node.name?.text.startsWith('stry') === true) return
        if (ts.isConditionalExpression(node) && isMutantSwitch(node.condition))
          return visit(node.whenFalse)
        if (
          ts.isCallExpression(node) &&
          ts.isPropertyAccessExpression(node.expression) &&
          node.expression.expression.getText(file).toLowerCase().endsWith(receiver.toLowerCase())
        )
          called.add(node.expression.name.text)
        ts.forEachChild(node, visit)
      }
      visit(file)
    }

    expect(
      [...(BASELINED_DEPENDENCIES as Record<string, readonly string[]>)[holder]!].sort()
    ).toEqual([...called].sort())
  })

  // Scenario: the installed `jwa`, read as syntax for the methods it calls on the `Hmac`, `Sign` and `Verify` objects that
  // `crypto` hands it (`hmac.update`, `hmac.digest`, `signer.sign`, `verifier.verify`). Expected: exactly the methods the lists of
  // `Hmac.prototype`, `Sign.prototype` and `Verify.prototype` hold. Why: these are read at each verification, so a replaced
  // `Hmac.prototype.digest` forges a token while `timingSafeEqual` is untouched.
  it.each([
    ['hmac', 'Hmac.prototype'],
    ['signer', 'Sign.prototype'],
    ['verifier', 'Verify.prototype']
  ] as const)('lists exactly the methods jwa calls on %s', (receiver, holder) => {
    const file = createRequire(
      createRequire(createRequire(require.resolve('@nestjs/jwt')).resolve('jsonwebtoken')).resolve(
        'jws'
      )
    ).resolve('jwa')
    const called = new Set<string>()
    const source = ts.createSourceFile(
      file,
      readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true
    )
    const visit = (node: ts.Node): void => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === receiver
      )
        called.add(node.expression.name.text)
      ts.forEachChild(node, visit)
    }
    visit(source)

    expect([...BASELINED_DEPENDENCIES[holder]].sort()).toEqual([...called].sort())
  })

  // Scenario: the sources, read as syntax for the methods they call on what `createHash` and `createHmac` return
  // (`createHash('sha256').update(x).digest('hex')`). Expected: exactly the methods the lists of `Hash.prototype` and
  // `Hmac.prototype` hold. Why: those objects' `update` and `digest` are read at each call, so a replaced one makes a wrong
  // secret compute the digest that was stored, or stores another.
  it.each([
    ['createHash', 'Hash.prototype'],
    ['createHmac', 'Hmac.prototype']
  ] as const)(
    'lists exactly the methods the sources call on what %s returns',
    (factory, holder) => {
      const called = new Set<string>()
      const rootedAt = (node: ts.Expression): boolean => {
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression))
          return node.expression.text === factory
        if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression))
          return rootedAt(node.expression.expression)
        return false
      }
      for (const path of sourceFiles()) {
        if (CAPTURING.some((file) => path.endsWith(file))) continue
        const file = ts.createSourceFile(
          path,
          readFileSync(path, 'utf8'),
          ts.ScriptTarget.Latest,
          true
        )
        const visit = (node: ts.Node): void => {
          if (ts.isFunctionDeclaration(node) && node.name?.text.startsWith('stry') === true) return
          if (ts.isConditionalExpression(node) && isMutantSwitch(node.condition))
            return visit(node.whenFalse)
          if (
            ts.isCallExpression(node) &&
            ts.isPropertyAccessExpression(node.expression) &&
            rootedAt(node.expression.expression) &&
            ['update', 'digest'].includes(node.expression.name.text)
          )
            called.add(node.expression.name.text)
          ts.forEachChild(node, visit)
        }
        visit(file)
      }

      expect([...BASELINED_DEPENDENCIES[holder]].sort()).toEqual([...called].sort())
    }
  )

  // Scenario: the sources, read as syntax for the methods they call on the objects `createCipheriv` and `createDecipheriv` hand
  // back (`cipher.update`, `decipher.setAuthTag`, `decipher.final`). Expected: exactly the methods the lists of
  // `Cipheriv.prototype` and `Decipheriv.prototype` hold. Why: `decipher.final` is where a tampered ciphertext is refused, so a
  // replaced one accepts it.
  it.each([
    ['cipher', 'Cipheriv.prototype'],
    ['decipher', 'Decipheriv.prototype']
  ] as const)('lists exactly the methods the sources call on %s', (receiver, holder) => {
    const called = new Set<string>()
    const path = join(__dirname, '..', 'crypto', 'aes-gcm.ts')
    const file = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
    const visit = (node: ts.Node): void => {
      if (ts.isFunctionDeclaration(node) && node.name?.text.startsWith('stry') === true) return
      if (ts.isConditionalExpression(node) && isMutantSwitch(node.condition))
        return visit(node.whenFalse)
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === receiver
      )
        called.add(node.expression.name.text)
      ts.forEachChild(node, visit)
    }
    visit(file)

    expect([...BASELINED_DEPENDENCIES[holder]].sort()).toEqual([...called].sort())
  })
})

/** The names the installed JWT libraries take from `crypto`, found by reading their sources as syntax. */
function jwtLibraryCryptoReads(): string[] {
  const resolveFrom = (from: string, name: string): string => createRequire(from).resolve(name)
  const jwtFile = resolveFrom(require.resolve('@nestjs/jwt'), 'jsonwebtoken')
  const jwsFile = resolveFrom(jwtFile, 'jws')
  const jwaFile = resolveFrom(jwsFile, 'jwa')
  const names = new Set<string>()
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : walk(path)
      return entry.name.endsWith('.js') ? [path] : []
    })
  for (const root of [jwtFile, jwsFile, jwaFile].map((file) => dirname(file)))
    for (const path of walk(root)) {
      const file = ts.createSourceFile(
        path,
        readFileSync(path, 'utf8'),
        ts.ScriptTarget.Latest,
        true
      )
      const visit = (node: ts.Node): void => {
        if (
          ts.isPropertyAccessExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === 'crypto'
        )
          names.add(node.name.text)
        if (
          ts.isVariableDeclaration(node) &&
          ts.isObjectBindingPattern(node.name) &&
          node.initializer !== undefined &&
          ts.isCallExpression(node.initializer) &&
          node.initializer.expression.getText(file) === 'require' &&
          /crypto/.test(node.initializer.arguments[0]?.getText(file) ?? '')
        )
          for (const element of node.name.elements)
            names.add((element.propertyName ?? element.name).getText(file))
        ts.forEachChild(node, visit)
      }
      visit(file)
    }
  return [...names]
}
