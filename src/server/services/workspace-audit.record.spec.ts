/**
 * @fileoverview Tests for `WorkspaceAuditService.record`: the library hands an invitation event to the
 * host's audit port without waiting for it, and a port that throws, rejects or never answers changes
 * nothing for the caller and writes only the event type and a library error code to the log.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { WorkspaceAuditEvent } from '../interfaces/workspace-audit.interface'
import { WORKSPACE_REF, workspaceOptions } from './__tests__/workspace-service-harness'
import { WorkspaceAuditService } from './workspace-audit.service'

const EVENT: WorkspaceAuditEvent = {
  type: 'member.invited',
  ...WORKSPACE_REF,
  actorUserId: 'owner-1',
  email: 'new@example.com',
  role: 'viewer',
  at: '2026-01-10T12:00:00.000Z'
}

/** Lets every pending microtask and the detached wait settle. */
async function settled(): Promise<void> {
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve()
}

function build(append: jest.Mock | (() => unknown)): WorkspaceAuditService {
  return new WorkspaceAuditService({ append } as never, {} as never, workspaceOptions())
}

describe('WorkspaceAuditService.record', () => {
  let logged: jest.SpyInstance

  beforeEach(() => {
    logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('hands the event to the port and returns at once', async () => {
    const append = jest.fn().mockResolvedValue(undefined)

    expect(build(append).record(EVENT)).toBeUndefined()
    await settled()

    expect(append).toHaveBeenCalledWith(EVENT)
    expect(logged).not.toHaveBeenCalled()
  })

  it('returns while the port never settles', async () => {
    const append = jest.fn().mockReturnValue(new Promise<void>(() => undefined))

    expect(build(append).record(EVENT)).toBeUndefined()
    await settled()

    expect(append).toHaveBeenCalledTimes(1)
    expect(logged).not.toHaveBeenCalled()
  })

  it.each([
    [
      'a synchronous throw of the guarded wrapper',
      () => {
        throw new AuthException(AUTH_ERROR_CODES.INTERNAL)
      },
      AUTH_ERROR_CODES.INTERNAL
    ],
    [
      'a rejected promise',
      () => Promise.reject(new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)),
      AUTH_ERROR_CODES.SERVICE_UNAVAILABLE
    ],
    [
      'a rejection that is not an Error',
      () => Promise.reject('db down for new@example.com'),
      'unknown'
    ],
    ['a plain error', () => Promise.reject(new Error('boom new@example.com')), 'unknown'],
    [
      'a host object with a code of its own',
      () => Promise.reject({ code: 'new@example.com' }),
      'unknown'
    ],
    [
      "a host exception with a code that is not the library's",
      () => Promise.reject(new AuthException('new@example.com' as never)),
      'unknown'
    ]
  ])('absorbs %s and logs the type and the code only', async (_name, run, code) => {
    expect(() => build(run).record(EVENT)).not.toThrow()
    await settled()

    expect(logged).toHaveBeenCalledTimes(1)
    expect(logged).toHaveBeenCalledWith({
      type: 'member.invited',
      code,
      event: 'AUTH_WORKSPACE_AUDIT_APPEND_FAILED',
      message: 'a workspace audit event could not be appended'
    })
  })

  it('absorbs a port whose method is a throwing getter', async () => {
    const port = {
      get append(): never {
        throw new Error('getter')
      }
    }
    const service = new WorkspaceAuditService(port as never, {} as never, workspaceOptions())

    expect(() => service.record(EVENT)).not.toThrow()
    await settled()

    expect(logged).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'member.invited', code: 'unknown' })
    )
  })
})
