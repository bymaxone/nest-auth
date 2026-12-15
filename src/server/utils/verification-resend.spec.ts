import { Logger } from '@nestjs/common'

import { answerVerificationResend } from './verification-resend'
import { sleep } from './sleep'

jest.mock('./sleep', () => ({ sleep: jest.fn().mockResolvedValue(undefined) }))

const redis = { setnx: jest.fn(), del: jest.fn(), ttl: jest.fn() }
const logger = new Logger()
const send = jest.fn()

/** Runs one resend that began 100 ms ago under a 300 ms floor. */
function resend(): ReturnType<typeof answerVerificationResend> {
  return answerVerificationResend(redis, logger, {
    cooldownKey: 'resend:email_verification:abc',
    expiresInSeconds: 600,
    floorMs: 300,
    start: Date.now() - 100,
    send
  })
}

describe('answerVerificationResend', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: 1_000_000 })
    jest.clearAllMocks()
    redis.ttl.mockResolvedValue(42)
    send.mockResolvedValue(undefined)
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  // The claim is what allows the send, and the caller is told the whole cooldown it just started.
  it('claims the cooldown for its full length, sends, and answers after the floor', async () => {
    redis.setnx.mockResolvedValue(true)

    await expect(resend()).resolves.toStrictEqual({
      expiresInSeconds: 600,
      resendAvailableInSeconds: 60
    })

    expect(redis.setnx).toHaveBeenCalledWith('resend:email_verification:abc', 60)
    expect(send).toHaveBeenCalledTimes(1)
    expect(redis.ttl).not.toHaveBeenCalled()
    expect(sleep).toHaveBeenCalledWith(200)
  })

  // A running cooldown sends nothing and answers the nominal cooldown, never what is left of it,
  // after the same floor: the time left would tell an address that registered a moment ago from one
  // that did not.
  it('answers the nominal cooldown without sending while a cooldown runs', async () => {
    redis.setnx.mockResolvedValue(false)

    await expect(resend()).resolves.toStrictEqual({
      expiresInSeconds: 600,
      resendAvailableInSeconds: 60
    })

    expect(redis.ttl).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    expect(sleep).toHaveBeenCalledWith(200)
  })

  // A send that throws gives the cooldown back, so the retry it invites is not refused.
  it('releases the cooldown when the send throws', async () => {
    redis.setnx.mockResolvedValue(true)
    send.mockRejectedValue(new Error('lookup failed'))

    await expect(resend()).rejects.toThrow('lookup failed')

    expect(redis.del).toHaveBeenCalledWith('resend:email_verification:abc')
  })
})
