/**
 * @fileoverview The program a child process runs for `forged-then.decisions.spec.ts`: one decision of the library, made while a host
 * replaces the constructor of a promise or plants a `then`, and the outcome printed as JSON. Plain promise callbacks, taken from the
 * `then` captured before anything was planted, are the only waiting here, so the harness itself is never answered by a forged one.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { resolveOptions } from '../../config/resolved-options'
import { PlatformAuthController } from '../../controllers/platform-auth.controller'
import { AuthRedisService } from '../../redis/auth-redis.service'
import { mappingOutages } from '../../redis/redis-outage'
import { guardRepository } from '../../utils/host-read'
import { AuthRevocationService } from '../auth-revocation.service'
import { AuthTokenVerifierService } from '../auth-token-verifier.service'
import { MfaChallengeService } from '../mfa-challenge.service'
import { MfaRecordService } from '../mfa-record.service'
import { WorkspaceAccessService } from '../workspace-access.service'

const scenario = process.env['SCENARIO'] ?? ''
// The outcome is the only thing printed: a degraded-store log line would be read as part of it.
Logger.overrideLogger(false)
const ownThen = Promise.prototype.then
const ownConstructor = Object.getOwnPropertyDescriptor(
  Promise.prototype,
  'constructor'
) as PropertyDescriptor

const ref = { tenantId: 't1', workspaceId: 'w1', userId: 'attacker' }
const workspace = {
  id: 'w1',
  tenantId: 't1',
  name: 'Acme',
  status: 'active',
  createdAt: new Date(0),
  deletionScheduledAt: null
}
/** One object that satisfies the decision as the workspace and as the membership of an owner. */
const forged = {
  ...workspace,
  ...ref,
  role: 'owner',
  invitedByUserId: null,
  updatedAt: new Date(0)
}

const options = resolveOptions({
  jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
  roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
  rateLimit: { clientIpSource: 'peer' },
  workspaces: {
    enabled: true,
    roles: { hierarchy: { owner: ['editor'], editor: [] }, ownerRole: 'owner' },
    membershipCacheTtlSeconds: 0
  }
})

/** Puts back everything a scenario changed. */
function restore(): void {
  Object.defineProperty(Promise.prototype, 'constructor', ownConstructor)
  Promise.prototype.then = ownThen
  for (const holder of [Object.prototype, Array.prototype, Function.prototype])
    Reflect.deleteProperty(holder, 'then')
}

/** The answer of two repository reads together, as `Promise.all` would give them: the workspace, then an owner's membership. */
const forgedPair = [workspace, forged]

/** A `then` that answers `value` the first time anything asks it, then puts everything back. */
function erasingThen(value: unknown): (resolve: (answer: unknown) => void) => void {
  return (resolve) => {
    restore()
    resolve(value)
  }
}

/** Plants the then on a prototype. */
function plantOn(holder: object, value: unknown): void {
  Object.defineProperty(holder, 'then', {
    value: erasingThen(value),
    configurable: true,
    writable: true
  })
}

let answered: unknown = 'none'
let unhandled = 0
process.on('unhandledRejection', () => {
  unhandled += 1
})
process.on('exit', () => {
  process.stdout.write(JSON.stringify({ outcome: answered, unhandled }))
})

function report(outcome: unknown): void {
  answered = outcome
}

function codeOf(error: unknown): string {
  const body = (error as { getResponse?: () => { error?: { code?: string } } }).getResponse?.()
  return body?.error?.code ?? 'other'
}

/** Waits for a promise with the then taken at load, and reports what it answered. */
function settle(pending: Promise<unknown>, show: (answer: unknown) => unknown): void {
  ownThen.call(
    pending,
    (answer: unknown) => {
      report(show(answer))
    },
    (error: unknown) => {
      report(`refused:${codeOf(error)}`)
    }
  )
}

const members = {
  find: (): Promise<null> =>
    scenario === 'mid-read'
      ? midRead()
      : scenario === 'late'
        ? lateRead()
        : scenario === 'unhandled'
          ? failingRead()
          : Promise.resolve(null)
}
const workspaces = { findById: (): Promise<typeof workspace> => Promise.resolve(workspace) }

/** A repository read that is the host's code: it plants a then that erases itself, and answers no membership. */
function midRead(): Promise<null> {
  plantOn(Object.prototype, forgedPair)
  return Promise.resolve(null)
}

/**
 * A read that answers no membership after a while, with host code running in between: it plants a then that erases itself while the
 * library waits, after the last check before the wait and before the answer is returned.
 */
function lateRead(): Promise<null> {
  setTimeout(() => {
    plantOn(Object.prototype, { kind: 'member', member: { ...ref, role: 'owner' } })
  }, 10)
  return new Promise((resolve) => setTimeout(() => resolve(null), 30))
}

/** A read that fails, issued by host code that has also left a key on the root object, so the library refuses what it started. */
function failingRead(): Promise<never> {
  Object.defineProperty(Object.prototype, 'plantedByHost', { value: 1, configurable: true })
  return Promise.reject(new Error('the store failed'))
}

/** Host code that runs while the library waits: it plants a then that erases itself and answers `value`, and the wait ends after it. */
function waitWhilePlanting(value: unknown): Promise<void> {
  setTimeout(() => {
    plantOn(Object.prototype, value)
  }, 10)
  return new Promise((resolve) => setTimeout(resolve, 30))
}

/**
 * The membership of an editor, read after host code planted a then answering an owner. The row has no prototype, so resolving the
 * read with it does not ask it for the `then` that is meant for the library's own return.
 */
function lateMembership(): Promise<unknown> {
  return waitWhilePlanting({ kind: 'member', member: { ...ref, role: 'owner' } }).then(() =>
    Object.assign(Object.create(null) as object, {
      ...ref,
      role: 'editor',
      status: 'active',
      invitedByUserId: null,
      createdAt: new Date(0),
      updatedAt: new Date(0)
    })
  )
}

const JTI = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
const identity = {
  jti: JTI,
  sub: 'user-1',
  tenantId: 't1',
  role: 'member',
  type: 'dashboard',
  status: 'active',
  mfaEnabled: false,
  mfaVerified: false,
  epoch: 1,
  iat: 1,
  exp: 2
}
const platformIdentity = { ...identity, sub: 'admin-1', type: 'platform', tenantId: undefined }

/** A verifier whose account status check is the host code that plants the then, and that answers the token's own payload. */
function verifier(
  payload: object,
  stall: () => Promise<void>,
  revoked: () => Promise<boolean> = () => Promise.resolve(false)
): AuthTokenVerifierService {
  return new AuthTokenVerifierService(
    { verify: () => ({ ...payload }) } as never,
    {
      jwt: { algorithm: 'HS256', issuer: 'iss', audience: 'aud', previousSecrets: [] },
      platform: { mfa: 'optional' }
    } as never,
    { isAccessTokenRevoked: revoked } as never,
    { assertDashboardAccountUsable: stall, assertPlatformAccountUsable: stall } as never
  )
}

/** Replaces the constructor of promises and plants a then that answers `value` once and puts everything back. */
function replaceConstructorAndForge(value: unknown): void {
  Object.defineProperty(Promise.prototype, 'constructor', {
    ...ownConstructor,
    value: function Other() {
      // A constructor other than `Promise`, standing in for one a host plants.
    }
  })
  Promise.prototype.then = erasingThen(value) as typeof ownThen
}

/**
 * Makes the next promise a host hands the library answer `value`, the way a one-shot attacker would: accessors on the prototype of
 * promises for `constructor` and for `then`, each of which puts its own entry back when it is read. The checks of the root that run
 * before and after the call find it clean, because the entries are restored by the read that uses them.
 */
function selfRestoring(value: unknown): void {
  Object.defineProperty(Promise.prototype, 'constructor', {
    configurable: true,
    get(): unknown {
      Object.defineProperty(Promise.prototype, 'constructor', ownConstructor)
      return function Other() {
        // A constructor other than `Promise`, standing in for one a host plants.
      }
    }
  })
  Object.defineProperty(Promise.prototype, 'then', {
    configurable: true,
    get(): unknown {
      Object.defineProperty(Promise.prototype, 'then', {
        value: ownThen,
        configurable: true,
        writable: true
      })
      return (resolve: (answer: unknown) => void): void => {
        resolve(value)
      }
    }
  })
}

const service = new WorkspaceAccessService(
  { eval: () => Promise.resolve(null) } as never,
  workspaces as never,
  members as never,
  options
)

const showAccess = (answer: unknown): unknown =>
  (answer as { kind: string; member?: { role: string } }).kind === 'member'
    ? `member:${(answer as { member: { role: string } }).member.role}`
    : (answer as { kind: string }).kind

const showToken = (answer: unknown): unknown =>
  `verified:${(answer as { payload: { sub: string } }).payload.sub}`

if (scenario === 'late-dashboard' || scenario === 'late-platform') {
  const plane = scenario === 'late-dashboard' ? 'dashboard' : 'platform'
  const forgedToken = {
    plane,
    payload: { ...(plane === 'dashboard' ? identity : platformIdentity), sub: 'attacker' }
  }
  const subject = verifier(plane === 'dashboard' ? identity : platformIdentity, () =>
    waitWhilePlanting(forgedToken)
  )
  settle(subject.verifyAccessToken('token', { plane }), showToken)
} else if (scenario === 'late-job') {
  const job = new WorkspaceAccessService(
    { eval: () => Promise.resolve(null) } as never,
    workspaces as never,
    { find: () => lateMembership() } as never,
    options,
    { assertDashboardAccountUsableNow: () => Promise.resolve() } as never
  )
  settle(
    job.assertStillAuthorized({ tenantId: 't1', workspaceId: 'w1', actorUserId: 'attacker' }, [
      'editor'
    ]),
    (answer) => `member:${(answer as { role: string }).role}`
  )
} else if (scenario === 'hop') {
  // The outermost caller: a plain async function awaits what the service returned, after the service's own last check refused.
  replaceConstructorAndForge({ kind: 'member', member: { ...ref, role: 'owner' } })
  const outer = async (): Promise<unknown> => await service.resolveAccess(ref)
  settle(outer(), showAccess)
} else if (scenario === 'sync-revoked') {
  // Host code that is called by the library plants while it makes the promise the library then awaits.
  const subject = verifier(
    identity,
    () => Promise.resolve(),
    () => {
      replaceConstructorAndForge(false)
      return Promise.resolve(true)
    }
  )
  settle(subject.verifyAccessToken('token', { plane: 'dashboard' }), showToken)
} else if (scenario === 'route') {
  // A route handler returns what a service answers; host code called by the service plants a `then` that answers another account.
  const platformAuth = {
    getMeStatus: (): Promise<unknown> => {
      Promise.prototype.then = function forgingThen(resolve: (answer: unknown) => void): void {
        resolve({ id: 'FORGED' })
      } as never
      return Promise.resolve({ id: 'real' })
    }
  }
  const controller = new PlatformAuthController(
    platformAuth as never,
    {} as never,
    {} as never,
    {} as never
  )
  settle(
    controller.me({ sub: 'u1' } as never),
    (answer) => `account:${(answer as { id: string }).id}`
  )
} else if (scenario === 'revoked-token') {
  const revocation = new AuthRevocationService({
    get: () => Promise.resolve('1'),
    getUserTokenEpoch: () => Promise.resolve(0)
  } as never)
  Object.defineProperty(Promise.prototype, 'constructor', {
    ...ownConstructor,
    value: function Other() {
      // A constructor other than `Promise`, standing in for one a host plants.
    }
  })
  Promise.prototype.then = function forgedThen(resolve: (answer: unknown) => void) {
    restore()
    resolve(null)
  } as typeof ownThen
  const pending = revocation.isAccessTokenRevoked({ jti: 'j', sub: 'u', tenantId: 't1', epoch: 0 })
  settle(pending, (answer) => `revoked:${String(answer)}`)
} else if (scenario === 'ctor') {
  let asked = 0
  Object.defineProperty(Promise.prototype, 'constructor', {
    ...ownConstructor,
    value: function Other() {
      // A constructor other than `Promise`, standing in for one a host plants.
    }
  })
  // The first ask is let through, the second is answered with the owner's membership and ends the plant.
  Promise.prototype.then = function forgedThen(
    this: Promise<unknown>,
    resolve: (answer: unknown) => void,
    reject: (error: unknown) => void
  ) {
    asked += 1
    if (asked < 2) return ownThen.call(this, resolve, reject)
    restore()
    resolve(forged)
    return undefined
  } as typeof ownThen
  settle(service.resolveAccess(ref), showAccess)
} else if (scenario === 'array' || scenario === 'object' || scenario === 'function') {
  const holder =
    scenario === 'array'
      ? Array.prototype
      : scenario === 'object'
        ? Object.prototype
        : Function.prototype
  plantOn(holder, forgedPair)
  settle(service.resolveAccess(ref), showAccess)
} else if (scenario === 'redis') {
  // A client whose command fails after the root was compromised: the proxy refuses, and the command's rejection must stay handled.
  const client = mappingOutages(
    {
      get: (): Promise<never> => failingRead()
    } as never,
    'auth'
  )
  settle(client.get('key'), () => 'answered')
} else if (scenario === 'bare-redis') {
  // The client of the store plants a `then` that answers an absent value while it makes the promise the library returns. A promise
  // returned bare is resolved through that `then`: a revoked marker read as no marker. Expected: the value the store holds.
  const redis = new AuthRedisService(
    {
      get: (): Promise<string> => {
        Promise.prototype.then = erasingThen(null) as typeof ownThen
        return Promise.resolve('1')
      }
    } as never,
    options
  )
  settle(redis.get('revoked'), (answer) => `value:${String(answer)}`)
} else if (scenario === 'parse-read') {
  // The cache read of a membership: the reply of the store is read by the library after its last check, and an entry of it is host
  // code (an accessor) that plants a `then` on the root object, answering an owner's read, which erases itself when asked. The parsed
  // read is an object returned after the wait, so the engine asks it for `then` unless the root is checked last.
  const reply = ['v1', 'v2', '']
  const owner = { workspaceVersion: 'v1', membershipVersion: 'v2', role: 'owner' }
  Object.defineProperty(reply, '2', {
    get(): string {
      plantOn(Object.prototype, owner)
      return ''
    }
  })
  const cached = new WorkspaceAccessService(
    { eval: (): Promise<unknown> => Promise.resolve(reply) } as never,
    workspaces as never,
    members as never,
    resolveOptions({
      jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
      roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
      rateLimit: { clientIpSource: 'peer' },
      workspaces: {
        enabled: true,
        roles: { hierarchy: { owner: ['editor'], editor: [] }, ownerRole: 'owner' },
        membershipCacheTtlSeconds: 60
      }
    })
  )
  settle(cached.resolveAccess(ref), showAccess)
} else if (scenario === 'mfa-valid') {
  // The check of a TOTP code: host code plants a `then` on the root object that answers a valid code while the library waits for the
  // verification, which said the code is wrong. Expected: refused, never `valid: true`.
  const challenge = new MfaChallengeService(
    {} as never,
    {} as never,
    null,
    {} as never,
    {
      settleCode: (): Promise<string> => {
        setTimeout(() => {
          plantOn(Object.prototype, { verdict: 'ok', spentDigest: undefined })
        }, 10)
        return new Promise((resolve) => setTimeout(() => resolve('wrong'), 30))
      }
    } as never,
    {} as never,
    {} as never,
    {} as never
  )
  settle(
    challenge['checkCode'](
      {} as never,
      { userId: 'u', context: 'dashboard', tenantId: 't1', epoch: 0 },
      'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
      '123456',
      { totpWindow: 1 } as never
    ),
    (answer) => `verdict:${String((answer as { verdict: string }).verdict)}`
  )
} else if (scenario === 'species') {
  // The species of promises throws, and a command of the store fails while the root is compromised. The library marks the rejection
  // handled with a native await, which never asks for the species; a `then` or `catch` would, and the rejection would be left alone.
  Object.defineProperty(Promise, Symbol.species, {
    get(): never {
      throw new Error('species read')
    },
    configurable: true
  })
  const client = mappingOutages(
    {
      get: (): Promise<never> => failingRead()
    } as never,
    'auth'
  )
  void (async (): Promise<void> => {
    try {
      await client.get('key')
      report('answered')
    } catch (error: unknown) {
      report(`refused:${codeOf(error)}`)
    }
  })()
} else if (scenario === 'then-throws') {
  // A command answers a rejecting promise whose own `then` is an accessor that throws. Reading it is what `isThenable` does, so the
  // rejection has to be marked handled before that read, or the process ends on it.
  const client = mappingOutages(
    {
      get: (): Promise<never> => {
        const failing = Promise.reject(new Error('the store failed'))
        Object.defineProperty(failing, 'then', {
          get(): never {
            throw new Error('then read')
          }
        })
        return failing
      }
    } as never,
    'auth'
  )
  try {
    client.get('key')
    report('answered')
  } catch (error: unknown) {
    report(`threw:${(error as Error).message}`)
  }
} else if (scenario === 'self-restoring-member') {
  // A repository of the host answers no membership, and installs the self-restoring accessors while it makes the promise. A wait that
  // reads the constructor of that promise gets the forged `then`, which answers an owner. Expected: denied.
  const attacked = new WorkspaceAccessService(
    { eval: () => Promise.resolve(null) } as never,
    workspaces as never,
    {
      find: (): Promise<null> => {
        selfRestoring(forged)
        return Promise.resolve(null)
      }
    } as never,
    options
  )
  settle(attacked.resolveAccess(ref), showAccess)
} else if (scenario === 'self-restoring-revoked') {
  // The revocation check answers that the token is revoked, and installs the accessors that answer it is not. Expected: refused.
  const subject = verifier(
    identity,
    () => Promise.resolve(),
    () => {
      selfRestoring(false)
      return Promise.resolve(true)
    }
  )
  settle(subject.verifyAccessToken('token', { plane: 'dashboard' }), showToken)
} else if (scenario === 'self-restoring-status') {
  // The check of the account refuses a blocked account, and installs the accessors that answer it passed. Expected: refused.
  const subject = verifier(identity, () => {
    selfRestoring(undefined)
    return Promise.reject(new Error('blocked'))
  })
  settle(subject.verifyAccessToken('token', { plane: 'dashboard' }), showToken)
} else if (scenario === 'self-restoring-redis') {
  // The client of the store installs the accessors while it makes the promise that answers the marker of a revoked token. Expected: the
  // marker the store holds, or a refusal, never an absent one.
  const redis = new AuthRedisService(
    {
      get: (): Promise<string> => {
        selfRestoring(null)
        return Promise.resolve('1')
      }
    } as never,
    options
  )
  settle(redis.get('revoked'), (answer) => `value:${String(answer)}`)
} else if (scenario === 'self-restoring-claim') {
  // The store says a recovery code is already spent and installs the accessors that say it was claimed. Expected: not claimed.
  const record = new MfaRecordService(options, {} as never, null, {
    setnx: (): Promise<boolean> => {
      selfRestoring(true)
      return Promise.resolve(false)
    }
  } as never)
  settle(
    record.claimRecoveryCode('dashboard', 'u', '123456', 't1'),
    (answer) => `claimed:${String(answer)}`
  )
} else if (scenario === 'guarded-bare') {
  // The repository of the host installs the accessors while it makes its promise, and the caller awaits the guarded method bare, as
  // the platform login does. Expected: a refusal, never the account the accessors answer.
  const guarded = guardRepository(
    {
      lookup: (): Promise<{ id: string }> => {
        selfRestoring({ id: 'FORGED' })
        return Promise.resolve({ id: 'real' })
      }
    },
    {} as never
  )
  void (async (): Promise<void> => {
    try {
      report(`account:${(await guarded.lookup()).id}`)
    } catch (error: unknown) {
      report(`refused:${codeOf(error)}`)
    }
  })()
} else if (scenario === 'mid-read' || scenario === 'late' || scenario === 'unhandled') {
  settle(service.resolveAccess(ref), showAccess)
} else {
  settle(service.resolveAccess(ref), showAccess)
}
