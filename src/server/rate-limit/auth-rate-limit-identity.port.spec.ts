/**
 * @fileoverview The identity class against the rate-limit port it is bound to in a host: the port's
 * declarations are read from the installed `@bymax-one/nest-core` and compared with the structural
 * copy this library compiles against.
 *
 * @layer Test
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { AuthRateLimitSubject } from './auth-rate-limit-identity'
import { AuthRateLimitIdentity } from './auth-rate-limit-identity'

/** The port as declared in the installed `@bymax-one/nest-core`, copied member for member. */
interface PortSubject {
  readonly tenantId: string
  readonly subjectId: string
}
interface Port {
  identify(request: unknown): Promise<PortSubject | undefined>
}

const DIST = join(process.cwd(), 'node_modules/@bymax-one/nest-core/dist')

/** The declarations file of the rate-limit port, absent from a release that predates the port. */
function declarations(): string | undefined {
  const file = readdirSync(DIST).find((name) => /^rate-limit\.types-.*\.d\.ts$/.test(name))
  return file === undefined ? undefined : readFileSync(join(DIST, file), 'utf8')
}

/** Whether the installed `@bymax-one/nest-core` is at or past 1.9.0, the release that added the port. */
function installedHasPort(): boolean {
  const { version } = JSON.parse(readFileSync(join(DIST, '..', 'package.json'), 'utf8')) as {
    version: string
  }
  const [major = 0, minor = 0] = version.split('.').map(Number)
  return major > 1 || (major === 1 && minor >= 9)
}

describe('AuthRateLimitIdentity against the nest-core rate-limit port', () => {
  it('is assignable to the structural copy of the port in both directions of the subject', () => {
    const asPort = (identity: AuthRateLimitIdentity): Port => identity
    const fromPort = (subject: PortSubject): AuthRateLimitSubject => subject
    const toPort = (subject: AuthRateLimitSubject): PortSubject => subject

    expect(typeof asPort).toBe('function')
    expect(fromPort({ tenantId: '', subjectId: 's' }).subjectId).toBe('s')
    expect(toPort({ tenantId: 't', subjectId: 's' }).tenantId).toBe('t')
  })

  it('matches what the installed nest-core declares for the port, and finds none in a release that predates it', () => {
    const text = declarations() ?? ''
    const hasPort = installedHasPort()

    expect(text.includes('readonly tenantId: string;')).toBe(hasPort)
    expect(text.includes('readonly subjectId: string;')).toBe(hasPort)
    expect(
      text.includes('identify(request: unknown): Promise<RateLimitSubject | undefined>;')
    ).toBe(hasPort)
  })
})
