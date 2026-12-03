/**
 * MfaService — dropping a pending enrolment.
 *
 * Account deletion drops the enrolment through this method instead of spelling the Redis key
 * itself. The key literal below is the same one `mfa.service.spec.ts` pins for `setup()`, so the
 * two specs together fix `discardSetup` and `setup` to one key. Kept apart from that file because
 * it is already over the size limit.
 *
 * @layer Service
 */

import { MfaService } from './mfa.service'
import { hmacSha256 } from '../crypto/secure-token'

const HMAC_KEY = 'test-hmac-key'

const mockRedis = { del: jest.fn() }

function build(): MfaService {
  const none = undefined as never
  return new MfaService(
    { hmacKey: HMAC_KEY } as never,
    none,
    none,
    mockRedis as never,
    none,
    none,
    none,
    none,
    none,
    none,
    none,
    none,
    none
  )
}

describe('MfaService.discardSetup', () => {
  beforeEach(() => {
    jest.resetAllMocks()
    mockRedis.del.mockResolvedValue(true)
  })

  // Scenario: an account is deleted while its enrolment is pending. Expected: exactly the key
  // setup() claims is deleted. Why: a different spelling would leave the enrolment in Redis until
  // its TTL, and nothing would fail.
  it('deletes the key setup claims for the tenant-scoped subject', async () => {
    await build().discardSetup('user-1', 'tenant-1')

    expect(mockRedis.del).toHaveBeenCalledTimes(1)
    expect(mockRedis.del).toHaveBeenCalledWith(
      `mfa_setup:${hmacSha256('dashboard:8:tenant-1:user-1', HMAC_KEY)}`
    )
  })

  // Scenario: the same user id in two tenants. Expected: two different keys. Why: a key without the
  // tenant would let one tenant's deletion drop another tenant's enrolment.
  it('never shares a key between tenants', async () => {
    await build().discardSetup('user-1', 'tenant-1')
    await build().discardSetup('user-1', 'tenant-2')

    const [first, second] = mockRedis.del.mock.calls.map(([key]) => String(key))
    expect(first).not.toBe(second)
  })

  it('resolves when there is no enrolment to drop', async () => {
    mockRedis.del.mockResolvedValue(false)

    await expect(build().discardSetup('user-1', 'tenant-1')).resolves.toBeUndefined()
  })

  it('propagates a store failure rather than report the enrolment dropped', async () => {
    const failure = new Error('redis down')
    mockRedis.del.mockRejectedValue(failure)

    await expect(build().discardSetup('user-1', 'tenant-1')).rejects.toBe(failure)
  })
})
