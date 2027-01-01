/**
 * @fileoverview Every flag is exactly `true` or `false` and every documented-set option is one of its
 * documented values, at boot. A flag read as `if (x)` in one place and `=== false` in another is
 * decided by whichever reader sees a value that is neither, and an option compared with `===` falls
 * through to its default branch on a typo; both are refused instead.
 *
 * @layer Test
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import * as ts from 'typescript'

import { resolveOptions } from './resolved-options'
import {
  BOOLEAN_OPTIONS,
  BOOLEAN_OR_FUNCTION_OPTIONS,
  CONTROLLER_FLAGS,
  ENUM_OPTIONS,
  readControllerFlags
} from './enum-boolean-options'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'

const SECRET = 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B'

/** A value read back as the type a test needs it to be, for options a typed call would refuse. */
function untyped<T>(value: unknown): T {
  return value as T
}

/** Options with `value` at the dotted `path`, plus what the owning group needs to resolve. */
function optionsAt(path: string, value: unknown): BymaxAuthModuleOptions {
  const options: Record<string, unknown> = {
    jwt: { secret: SECRET },
    roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
    rateLimit: { clientIpSource: 'peer' }
  }
  const steps = path.split('.')
  const first = steps[0] as string
  if (first === 'workspaces') {
    options.workspaces = {
      enabled: true,
      roles: { hierarchy: { owner: ['editor'], editor: [] }, ownerRole: 'owner' }
    }
  }
  if (first === 'apiKeys') {
    options.apiKeys = {
      enabled: true,
      pepper: 'Zt8#vB3@nM6$qL9%wE2^rY5&uI1*oP4(aS7)dF0!gH',
      scopes: ['read']
    }
  }
  if (first === 'platform')
    options.roles = { hierarchy: { ADMIN: [] }, platformHierarchy: { P: [] } }
  if (path === 'platform.tokenDelivery') {
    options.platform = { enabled: true, trustedOrigins: ['https://admin.example.com'] }
  }
  if (path === 'platform.mfa') {
    // 'required' is accepted only with the plane on and the mfa group present; the other values and
    // every refused one are judged by the option-value check, which runs the same way here.
    options.platform = { enabled: true }
    options.mfa = { encryptionKey: Buffer.alloc(32, 7).toString('base64'), issuer: 'Example' }
  }
  if (path === 'oauth.centralCallback.enabled') options.oauth = CENTRAL_HOSTS
  if (path === 'enforceTenantBinding') options.tenantIdResolver = () => 't1'
  if (path === 'secureCookies' && value === false) options.environment = 'development'
  if (path === 'cookies.sameSite' && value === 'none') {
    options.cookies = { trustedOrigins: ['https://app.example.com'] }
  }
  let node = options
  for (const step of steps.slice(0, -1)) {
    node[step] = { ...((node[step] as Record<string, unknown> | undefined) ?? {}) }
    node = node[step] as Record<string, unknown>
  }
  node[steps[steps.length - 1] as string] = value
  if (!('jwt' in options && 'roles' in options && 'rateLimit' in options)) {
    throw new Error('the base options lost a required group')
  }
  return untyped<BymaxAuthModuleOptions>(options)
}

/** The mode, once on, needs a way to say which hosts may start a sign-in. */
const CENTRAL_HOSTS = { centralCallback: { allowedHosts: ['a.example.com'] } }

/** The values a flag can arrive as from an environment variable or untyped code, none of them a boolean. */
const NOT_A_BOOLEAN: [string, unknown][] = [
  ['an empty string', ''],
  ['zero', 0],
  ['one', 1],
  ["'false'", 'false'],
  ["'no'", 'no'],
  ['an object', {}],
  ['an array', []]
]

const FLAGS = [...BOOLEAN_OPTIONS, ...BOOLEAN_OR_FUNCTION_OPTIONS]

describe('flags at boot', () => {
  // Scenario: each flag given a value that is not a boolean. Expected: refused, naming the option, with
  // the type and never the content. Why: the rate-limit guard reads its flag as `if (!enabled) return true`,
  // so a flag that is falsy and not `false` would disable it if it reached the guard.
  describe.each(FLAGS)('%s', (path) => {
    it.each(NOT_A_BOOLEAN)('refuses %s', (_label, value) => {
      expect(() => resolveOptions(optionsAt(path, value))).toThrow(
        new RegExp(
          `^\\[BymaxAuthModule\\] ${path.replace('.', '\\.')} must be true or false \\(received `
        )
      )
    })

    // Scenario: true and false. Expected: both resolve.
    it.each([true, false])('takes %s', (value) => {
      expect(() => resolveOptions(optionsAt(path, value))).not.toThrow()
    })
  })

  // Scenario: a flag that is a function or a boolean. Expected: a function resolves.
  it('takes a function for workspaces.allowCreate', () => {
    expect(() => resolveOptions(optionsAt('workspaces.allowCreate', () => true))).not.toThrow()
  })

  // Scenario: a secret passed to a flag by mistake. Expected: the refusal names the type and never the secret.
  it('never prints a string given to a flag', () => {
    const secret = 'hunter2-not-a-flag'
    let message = ''
    try {
      resolveOptions(optionsAt('rateLimit.enabled', secret))
    } catch (error) {
      message = error instanceof Error ? error.message : ''
    }

    expect(message).toContain('received a string')
    expect(message).not.toContain(secret)
  })

  // Scenario: values the readers disagree on. Expected: each is refused at boot, before a reader sees it.
  it.each([
    ['rateLimit.enabled', ''],
    ['rateLimit.writeExternalMarker', 'true'],
    ['events.enabled', 'true'],
    ['emailVerification.required', ''],
    ['secureCookies', 0],
    ['sessions.enabled', '']
  ])('refuses %s set to %p, which a reader would have taken for off', (path, value) => {
    expect(() => resolveOptions(optionsAt(path, value))).toThrow('must be true or false')
  })

  // Scenario: a mistyped events string option while the log is off. Expected: refused at boot all the same.
  it.each([
    ['events.mode', 'sometimes'],
    ['events.storeEmail', 'hashed'],
    ['events.storeIp', 'half']
  ])('refuses %s set to %p although the log is off', (path, value) => {
    expect(() => resolveOptions(optionsAt(path, value))).toThrow(`${path} must be one of`)
  })
})

describe('documented-set options at boot', () => {
  // Scenario: the table is read while the file collects, so an emptied table registers no case at all.
  // Expected: the keys are listed here, independently of the table, and the table carries exactly them.
  it('documents these options, and only these, as sets', () => {
    expect(Object.keys(ENUM_OPTIONS).sort()).toEqual(
      [
        'tokenDelivery',
        'environment',
        'cookies.sameSite',
        'platform.tokenDelivery',
        'platform.mfa',
        'passwordReset.method',
        'oauth.idTokenNonce',
        'openapi.errorBodies',
        'workspaces.memberEmailVisibility',
        'events.mode',
        'events.storeEmail',
        'events.storeIp',
        'tenants.mode'
      ].sort()
    )
  })

  for (const [path, allowed] of Object.entries(ENUM_OPTIONS)) {
    describe(path, () => {
      // Scenario: each documented value. Expected: resolves.
      it.each(allowed)('takes %s', (value) => {
        expect(() => resolveOptions(optionsAt(path, value))).not.toThrow()
      })

      // Scenario: a typo, a different case, an empty string, a number and a boolean. Expected: refused,
      // never folded to a documented value, naming the type and not the content.
      it.each([
        ['a typo', 'preupload'],
        ['a different case', allowed[0]?.toUpperCase()],
        ['an empty string', ''],
        ['a number', 5],
        ['a boolean', true]
      ])('refuses %s', (_label, value) => {
        let message = ''
        try {
          resolveOptions(optionsAt(path, value))
        } catch (error) {
          message = error instanceof Error ? error.message : ''
        }

        expect(message).toContain(`${path} must be one of`)
        expect(message).not.toContain('preupload')
      })
    })
  }

  // Scenario: the misspelling 'prodution'. Expected: refused, and the documented value makes cookies Secure.
  it('refuses environment "prodution" and keeps production secure', () => {
    expect(() => resolveOptions(optionsAt('environment', 'prodution'))).toThrow(
      "environment must be one of 'production', 'development', 'test'"
    )
    expect(resolveOptions(optionsAt('environment', 'production')).secureCookies).toBe(true)
  })
})

describe('controller flags', () => {
  // Scenario: each controller flag given a non-boolean. Expected: refused by the check registerAsync runs.
  it.each(CONTROLLER_FLAGS)('controllers.%s is true or false', async (name) => {
    const { validateControllerFlags } = await import('./enum-boolean-options')

    expect(() => validateControllerFlags({ [name]: 'false' })).toThrow(
      `controllers.${name} must be true or false (received a string)`
    )
    expect(() => validateControllerFlags({ [name]: true })).not.toThrow()
    expect(() => validateControllerFlags(undefined)).not.toThrow()
  })
})

const interfacesDir = join(__dirname, '..', 'interfaces')

/**
 * Collects every property typed `boolean`, or a union of string literals, reachable from
 * `BymaxAuthModuleOptions`, with the dotted path a host writes it at.
 *
 * The files are not listed: each group is found through the type its property is declared with, and
 * that type is looked up in the file that declares it or the interface file it is imported from. A
 * group moved to a file of its own therefore cannot drop out of the check.
 */
class DeclaredOptionsWalker {
  readonly flags: string[] = []
  readonly sets: string[] = []
  private readonly sources = new Map<string, ts.SourceFile>()
  private readonly seen = new Set<string>()

  run(): this {
    this.resolve('BymaxAuthModuleOptions', this.load('auth-module-options.interface.ts'), [])
    return this
  }

  private load(file: string): ts.SourceFile {
    const path = join(interfacesDir, file)
    let source = this.sources.get(path)
    if (source === undefined) {
      source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
      this.sources.set(path, source)
    }
    return source
  }

  /** The interface file each imported name comes from. */
  private importsOf(source: ts.SourceFile): Map<string, string> {
    const from = new Map<string, string>()
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement)) continue
      const specifier = (statement.moduleSpecifier as ts.StringLiteral).text
      const bindings = statement.importClause?.namedBindings
      if (!/^\.\/.+\.interface$/.test(specifier) || bindings === undefined) continue
      if (!ts.isNamedImports(bindings)) continue
      for (const element of bindings.elements)
        from.set(element.name.text, `${specifier.slice(2)}.ts`)
    }
    return from
  }

  private declarationOf(
    name: string,
    source: ts.SourceFile
  ): ts.InterfaceDeclaration | ts.TypeAliasDeclaration | undefined {
    return source.statements
      .filter(
        (statement): statement is ts.InterfaceDeclaration | ts.TypeAliasDeclaration =>
          ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)
      )
      .find((statement) => statement.name.text === name)
  }

  /** Reads the group type named `name`, as the options at `path` hold it. */
  private resolve(name: string, source: ts.SourceFile, path: string[]): void {
    const key = `${source.fileName}#${name}@${path.join('.')}`
    if (this.seen.has(key)) return
    this.seen.add(key)
    const declared = this.declarationOf(name, source)
    if (declared === undefined) {
      const file = this.importsOf(source).get(name)
      if (file !== undefined) this.resolve(name, this.load(file), path)
      return
    }
    if (ts.isTypeAliasDeclaration(declared)) {
      this.walkShape(declared.type, source, path)
      return
    }
    for (const clause of declared.heritageClauses ?? []) {
      for (const parent of clause.types) this.resolve(parent.expression.getText(), source, path)
    }
    declared.members.forEach((member) => this.visit(member, source, path))
  }

  /** Reads a type that has members of its own: a literal, a named group, or their intersection. */
  private walkShape(type: ts.TypeNode, source: ts.SourceFile, path: string[]): void {
    if (ts.isTypeLiteralNode(type)) {
      type.members.forEach((member) => this.visit(member, source, path))
    } else if (ts.isTypeReferenceNode(type)) {
      this.resolve(type.typeName.getText(), source, path)
    } else if (ts.isIntersectionTypeNode(type)) {
      type.types.forEach((member) => this.walkShape(member, source, path))
    }
  }

  private visit(member: ts.TypeElement, source: ts.SourceFile, path: string[]): void {
    if (!ts.isPropertySignature(member) || member.type === undefined) return
    const here = [...path, member.name.getText()]
    if (member.type.kind === ts.SyntaxKind.BooleanKeyword) this.flags.push(here.join('.'))
    else if (isStringLiteralUnion(member.type)) this.sets.push(here.join('.'))
    else this.walkShape(member.type, source, here)
  }
}

function isStringLiteralUnion(type: ts.TypeNode): boolean {
  return (
    ts.isUnionTypeNode(type) &&
    type.types.every((part) => ts.isLiteralTypeNode(part) && ts.isStringLiteral(part.literal))
  )
}

describe('the option interfaces', () => {
  const declaredOptions = (): { flags: string[]; sets: string[] } =>
    new DeclaredOptionsWalker().run()

  /** The options an interface declares as a set, that a dedicated validator already checks. */
  const CHECKED_ELSEWHERE = ['apiKeys.auditMode']

  // Scenario: every boolean and every set of string literals that an option interface declares.
  // Expected: each is in a table of this module, so a new option cannot be added without being checked.
  it('has every declared flag and documented set in a validator table', () => {
    const { flags, sets } = declaredOptions()
    const checkedFlags = new Set([
      ...BOOLEAN_OPTIONS,
      ...BOOLEAN_OR_FUNCTION_OPTIONS,
      ...CONTROLLER_FLAGS.map((name) => `controllers.${name}`)
    ])
    const checkedSets = new Set(Object.keys(ENUM_OPTIONS))

    const missingFlags = flags.filter((path) => !checkedFlags.has(path))
    const missingSets = sets
      .filter((path) => !CHECKED_ELSEWHERE.includes(path))
      .filter((path) => !checkedSets.has(path))

    expect(missingFlags).toEqual([])
    expect(missingSets).toEqual([])
    expect(flags.length).toBeGreaterThan(15)
    expect(sets.length).toBeGreaterThan(4)
  })

  // Scenario: the groups the options interface reaches through a type imported from a file of its own.
  // Expected: the walk finds a flag and a set of each, so a group cannot fall out of the check by
  // moving to another file.
  it('reads the groups that live in a file of their own', () => {
    const { flags, sets } = declaredOptions()

    expect(flags).toEqual(
      expect.arrayContaining(['invitations.enabled', 'rateLimit.writeExternalMarker'])
    )
    expect(sets).toEqual(expect.arrayContaining(['oauth.idTokenNonce', 'openapi.errorBodies']))
  })
})

describe('what a refusal says', () => {
  // Scenario: a flag that may also be a function, given a string. Expected: refused as a flag, so the
  // function-or-boolean list is applied to it.
  it('refuses a string for workspaces.allowCreate', () => {
    expect(() => resolveOptions(optionsAt('workspaces.allowCreate', 'yes'))).toThrow(
      'workspaces.allowCreate must be true or false (received a string).'
    )
  })

  // Scenario: a documented-set option given a typo. Expected: the sentence closes with the type
  // received, as the flag refusals do.
  it('closes a documented-set refusal with the type received', () => {
    expect(() => resolveOptions(optionsAt('tokenDelivery', 'preupload'))).toThrow(
      "tokenDelivery must be one of 'cookie', 'bearer', 'both' (received a string)."
    )
  })

  // Scenario: the `controllers` group inside the options the factory returns. Expected: checked at
  // resolution too, not only on the object handed to registerAsync.
  it('refuses a controller flag inside the resolved options', () => {
    expect(() => resolveOptions(optionsAt('controllers.mfa', 'yes'))).toThrow(
      'controllers.mfa must be true or false (received a string)'
    )
  })

  // Scenario: `controllers` and each flag left unset as `undefined` or `null`. Expected: nothing is
  // read from them, so the result has no key at all; `null` is as unset as `undefined`, never an
  // object to be refused. Why: the registration tells "set to false" from "not set" by the key.
  it.each([undefined, null])('reads controllers given as %p as no flags', (controllers) => {
    expect(readControllerFlags(controllers)).toStrictEqual({})
  })

  // Scenario: controllers is not an object. Expected: the error names the `controllers` option.
  it('names the controllers option when it is not an object', () => {
    expect(() => readControllerFlags(1)).toThrow('controllers must be an object')
  })

  it('carries only the flags that are set, keeping a false one', () => {
    const flags = readControllerFlags({ auth: undefined, mfa: null, sessions: false, oauth: true })

    expect(flags).toStrictEqual({ sessions: false, oauth: true })
    expect(Object.keys(flags)).toEqual(['sessions', 'oauth'])
  })
})
