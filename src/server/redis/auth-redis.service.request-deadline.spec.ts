/**
 * @fileoverview A request the host's deadline already cut writes no session and rotates none:
 * `writeNewSession`, `rotateRefreshSession` and `writeRecoveredSession`, the three scripts that
 * make or replace a session, refuse before they reach the store. The same calls with a live deadline, or outside a request,
 * run the script.
 */

import { Test } from '@nestjs/testing'

import { BYMAX_AUTH_OPTIONS, BYMAX_AUTH_REDIS_CLIENT } from '../bymax-auth.constants'
import { underDeadline } from '../utils/request-deadline'
import { AuthRedisService } from './auth-redis.service'

const NEW_SESSION = {
  kind: 'dashboard' as const,
  tenantId: 'tenant-1',
  tokenHash: 'h1',
  sessionJson: '{"userId":"u1"}',
  familyId: 'f1',
  userId: 'u1',
  refreshTtl: 604800,
  expectedEpoch: 0
}
const ROTATION = {
  kind: 'dashboard' as const,
  tenantId: 'tenant-1',
  oldHash: 'old',
  newHash: 'new',
  newSessionJson: '{}',
  familyId: 'f1',
  userId: 'u1',
  refreshTtl: 60,
  graceTtl: 30
}
const RECOVERY = {
  kind: 'dashboard' as const,
  tenantId: 'tenant-1',
  newHash: 'new',
  newSessionJson: '{}',
  familyId: 'f1',
  userId: 'u1',
  refreshTtl: 60,
  expectedEpoch: 0
}

const WRITES = [
  ['writeNewSession', (s: AuthRedisService) => s.writeNewSession(NEW_SESSION)],
  ['rotateRefreshSession', (s: AuthRedisService) => s.rotateRefreshSession(ROTATION)],
  ['writeRecoveredSession', (s: AuthRedisService) => s.writeRecoveredSession(RECOVERY)]
] as const

describe('the request deadline on the session scripts of AuthRedisService', () => {
  const client = { eval: jest.fn() }
  let service: AuthRedisService

  beforeEach(async () => {
    client.eval.mockReset().mockResolvedValue(1)
    const module = await Test.createTestingModule({
      providers: [
        AuthRedisService,
        { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: client },
        { provide: BYMAX_AUTH_OPTIONS, useValue: { redisNamespace: 'auth', hmacKey: 'k' } }
      ]
    }).compile()
    service = module.get(AuthRedisService)
  })

  // Scenario: the deadline aborted before the write. Expected: the call rejects with the reason
  // the host gave and no script runs. Why: the client was already told the request failed.
  it.each(WRITES)('%s refuses once the deadline aborted', async (_name, write) => {
    const controller = new AbortController()
    const reason = new Error('Request deadline exceeded')
    controller.abort(reason)

    await expect(underDeadline(controller.signal, () => write(service))).rejects.toBe(reason)

    expect(client.eval).not.toHaveBeenCalled()
  })

  // Scenario: the deadline aborts while the caller waits on an earlier await. Expected: the
  // write is still refused. Why: the signal must hold across the awaits before the write.
  it.each(WRITES)(
    '%s refuses a deadline that aborted during an earlier await',
    async (_name, write) => {
      const controller = new AbortController()
      const reason = new Error('Request deadline exceeded')

      await expect(
        underDeadline(controller.signal, async () => {
          await new Promise<void>((resolve) => setImmediate(resolve))
          controller.abort(reason)
          await Promise.resolve()
          return write(service)
        })
      ).rejects.toBe(reason)

      expect(client.eval).not.toHaveBeenCalled()
    }
  )

  // Scenario: a live deadline, and no deadline at all. Expected: the script runs each time.
  it.each(WRITES)(
    '%s runs while the deadline has not passed, and outside a request',
    async (_name, write) => {
      await underDeadline(new AbortController().signal, () => write(service))
      await write(service)

      expect(client.eval).toHaveBeenCalledTimes(2)
    }
  )
})
