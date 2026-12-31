/**
 * @fileoverview `PlatformAuthService.revokeOtherPlatformSessions`: ends every platform session of one
 * administrator but the one whose refresh family the caller names.
 *
 * @layer Test
 */

import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_PLATFORM_USER_REPOSITORY
} from '../bymax-auth.constants'
import { AuthRedisService } from '../redis/auth-redis.service'
import { BruteForceService } from './brute-force.service'
import { PasswordService } from './password.service'
import { PlatformAuthService } from './platform-auth.service'
import { TokenManagerService } from './token-manager.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const SID = '11111111-2222-4333-8444-555555555555'
const OTHER = '66666666-7777-4888-9999-000000000000'
const redis = {
  smembers: jest.fn(),
  readSessionOwner: jest.fn(),
  revokeSessionsAndBumpEpoch: jest.fn(),
  bumpUserTokenEpoch: jest.fn()
}
const hooks = { onSessionsRevoked: jest.fn() }

/** Answers each `prt:` record from a table of member to [owner, family]. */
function records(table: Record<string, [string, string]>): void {
  redis.readSessionOwner.mockImplementation((key: string) => {
    const [userId, familyId] = table[key] ?? ['', undefined]
    return Promise.resolve({ userId, tenantId: undefined, familyId })
  })
}

describe('PlatformAuthService.revokeOtherPlatformSessions', () => {
  let service: PlatformAuthService

  beforeEach(async () => {
    jest.resetAllMocks()
    redis.revokeSessionsAndBumpEpoch.mockResolvedValue({ epoch: 2, revoked: ['a'] })
    const module = await Test.createTestingModule({
      providers: [
        PlatformAuthService,
        { provide: BYMAX_AUTH_OPTIONS, useValue: { hmacKey: 'k'.repeat(32), platform: {} } },
        { provide: GUARDED_PLATFORM_USER_REPOSITORY, useValue: {} },
        { provide: PasswordService, useValue: {} },
        { provide: TokenManagerService, useValue: {} },
        { provide: BruteForceService, useValue: {} },
        { provide: AuthRedisService, useValue: redis },
        hooksRefProvider(hooks)
      ]
    }).compile()
    service = module.get(PlatformAuthService)
  })

  /** The session whose record names the admin and the family is spared, and the others are announced as ended. */
  it('spares the session of the named family and announces the rest', async () => {
    redis.smembers.mockResolvedValue(['prt:a', 'prp:x', 'prt:b'])
    records({ 'prt:a': ['admin-1', OTHER], 'prt:b': ['admin-1', SID] })
    redis.revokeSessionsAndBumpEpoch.mockResolvedValue({ epoch: 2, revoked: ['a'] })

    await service.revokeOtherPlatformSessions('admin-1', SID)

    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledTimes(1)
    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledWith(
      'admin-1',
      undefined,
      'platform',
      'b'
    )
    expect(redis.readSessionOwner).not.toHaveBeenCalledWith('prp:x')
    expect(hooks.onSessionsRevoked).toHaveBeenCalledWith({
      userId: 'admin-1',
      plane: 'platform',
      reason: 'other_sessions_revoked',
      sessionIds: ['a']
    })
  })

  /** A record of another account that carries the same family is not the caller's session. */
  it('ignores a record that names another account', async () => {
    redis.smembers.mockResolvedValue(['prt:a'])
    records({ 'prt:a': ['someone-else', SID] })

    await service.revokeOtherPlatformSessions('admin-1', SID)

    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledTimes(1)
    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledWith('admin-1', undefined, 'platform')
  })

  /** A sid that cannot name a session ends every session, and the index is not read. */
  it.each([[undefined], ['not-a-session-id'], ['']])(
    'ends every session without reading the index for the sid %p',
    async (sid) => {
      redis.smembers.mockResolvedValue(['prt:a'])
      records({ 'prt:a': ['admin-1', SID] })

      await service.revokeOtherPlatformSessions('admin-1', sid)

      expect(redis.smembers).not.toHaveBeenCalled()
      expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledTimes(1)
      expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledWith(
        'admin-1',
        undefined,
        'platform'
      )
    }
  )

  /** A well-formed sid that matches no live session is looked up, and then every session ends. */
  it('ends every session for a sid that matches no live session', async () => {
    redis.smembers.mockResolvedValue(['prt:a'])
    records({ 'prt:a': ['admin-1', SID] })

    await service.revokeOtherPlatformSessions('admin-1', OTHER)

    expect(redis.smembers).toHaveBeenCalled()
    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledTimes(1)
    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledWith('admin-1', undefined, 'platform')
  })

  /** The records are read one after another to the last one, and reading stops at the match. */
  it('reads the records in turn until the family is found', async () => {
    const members = Array.from({ length: 45 }, (_, i) => `prt:m${i}`)
    redis.smembers.mockResolvedValue(members)
    records({ 'prt:m44': ['admin-1', SID] })

    await service.revokeOtherPlatformSessions('admin-1', SID)

    expect(redis.readSessionOwner).toHaveBeenCalledTimes(45)
    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledWith(
      'admin-1',
      undefined,
      'platform',
      'm44'
    )
  })

  /** A match early in the index spares the later records their reads. */
  it('stops reading once the family is found', async () => {
    redis.smembers.mockResolvedValue(Array.from({ length: 45 }, (_, i) => `prt:m${i}`))
    records({ 'prt:m3': ['admin-1', SID] })

    await service.revokeOtherPlatformSessions('admin-1', SID)

    expect(redis.readSessionOwner).toHaveBeenCalledTimes(4)
  })

  /** The caller's session rotates between the index read and its record read: the next lookup finds the successor. */
  it('spares the successor when the caller rotated during the lookup', async () => {
    redis.smembers.mockResolvedValueOnce(['prt:old']).mockResolvedValueOnce(['prt:new'])
    records({ 'prt:new': ['admin-1', SID] })

    await service.revokeOtherPlatformSessions('admin-1', SID)

    expect(redis.smembers).toHaveBeenCalledTimes(2)
    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledTimes(1)
    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledWith(
      'admin-1',
      undefined,
      'platform',
      'new'
    )
  })

  /** A record read that fails is the last one made: no later record is still being read when the sweep starts. */
  it('reads no further record after one is refused', async () => {
    redis.smembers.mockResolvedValue(['prt:a', 'prt:b'])
    redis.readSessionOwner.mockRejectedValueOnce(new Error('record down'))
    redis.revokeSessionsAndBumpEpoch.mockResolvedValue({ epoch: 2, revoked: [] })

    await expect(service.revokeOtherPlatformSessions('admin-1', SID)).rejects.toThrow('record down')
    expect(redis.readSessionOwner).toHaveBeenCalledTimes(1)
    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledTimes(1)
  })

  /** The spared session rotates away before the script runs: the lookup follows it, and gives up after three. */
  it('looks the session up again when it rotated away, three times at most', async () => {
    redis.smembers.mockResolvedValue(['prt:a'])
    records({ 'prt:a': ['admin-1', SID] })
    redis.revokeSessionsAndBumpEpoch
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ epoch: 3, revoked: [] })

    await service.revokeOtherPlatformSessions('admin-1', SID)
    expect(redis.smembers).toHaveBeenCalledTimes(3)

    redis.smembers.mockClear()
    redis.revokeSessionsAndBumpEpoch.mockReset().mockResolvedValue(null)
    await service.revokeOtherPlatformSessions('admin-1', SID)
    expect(redis.smembers).toHaveBeenCalledTimes(3)
    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledTimes(4)
    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenLastCalledWith(
      'admin-1',
      undefined,
      'platform'
    )
  })

  /** A refused read ends every session first, and the original refusal is the one that reaches the caller. */
  it.each([
    ['the index', (): void => void redis.smembers.mockRejectedValue(new Error('index down'))],
    [
      'a record',
      (): void => {
        redis.smembers.mockResolvedValue(['prt:a'])
        redis.readSessionOwner.mockRejectedValue(new Error('index down'))
      }
    ]
  ])('ends every session and raises when %s cannot be read', async (_what, refuse) => {
    refuse()
    redis.revokeSessionsAndBumpEpoch.mockRejectedValue(new Error('also down'))
    redis.bumpUserTokenEpoch.mockResolvedValue(1)

    await expect(service.revokeOtherPlatformSessions('admin-1', SID)).rejects.toThrow('index down')
    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledWith('admin-1', undefined, 'platform')
  })
})
