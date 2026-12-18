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

function declarations(): string {
  const file = readdirSync(DIST).find((name) => /^rate-limit\.types-.*\.d\.ts$/.test(name))
  if (file === undefined) throw new Error('the nest-core rate-limit declarations were not found')
  return readFileSync(join(DIST, file), 'utf8')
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

  it('matches what the installed nest-core declares for the subject and the identify method', () => {
    const text = declarations()

    expect(text).toMatch(/readonly tenantId: string;/)
    expect(text).toMatch(/readonly subjectId: string;/)
    expect(text).toContain('identify(request: unknown): Promise<RateLimitSubject | undefined>;')
  })
})
