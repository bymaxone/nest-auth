/**
 * @fileoverview The refusal code of a registration whose first session a revocation overtook.
 *
 * `POST /register` documents `auth.forbidden` among its errors and not `auth.token_invalid`, so a
 * client generated from the OpenAPI document knows how to read the first and not the second.
 *
 * @layer Test
 */

import request from 'supertest'

import { AUTH_ERROR_CODES } from '../../src/server/errors/auth-error-codes'
import { OPERATION_ERRORS } from '../../src/server/openapi/operation-errors'
import { AuthRedisService } from '../../src/server/redis/auth-redis.service'
import { TokenManagerService } from '../../src/server/services/token-manager.service'
import { bootstrapTestApp } from './setup'
import type { BootstrappedTestApp } from './setup'

describe('a registration that a revocation overtook (E2E)', () => {
  let boot: BootstrappedTestApp

  beforeEach(async () => {
    boot = await bootstrapTestApp({ tokenDelivery: 'bearer' }, { controllers: { auth: true } })
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    await boot.app.close()
  })

  // Scenario: the account's token epoch advances after `register` read it and before the first
  // session is stored. Expected: 403 with the code the route documents, and no session was opened.
  // Why: the default refusal code is not one `POST /register` lists.
  it('answers with a code the route documents', async () => {
    const tokens = boot.app.get(TokenManagerService)
    const redis = boot.app.get(AuthRedisService)
    const read = tokens.readEpoch.bind(tokens)
    jest.spyOn(tokens, 'readEpoch').mockImplementationOnce(async (userId, tenantId, plane) => {
      const epoch = await read(userId, tenantId, plane)
      await redis.bumpUserTokenEpoch(userId, tenantId, plane)
      return epoch
    })

    const res = await request(boot.app.getHttpServer()).post('/register').send({
      email: 'refused@example.com',
      password: 'RegisterRefusal456!-xyz',
      name: 'Refused',
      tenantId: 'tenant-1'
    })

    expect({
      status: res.status,
      code: (res.body as { error?: { code?: string } }).error?.code,
      documented: OPERATION_ERRORS.auth['AuthController.register']?.includes(
        AUTH_ERROR_CODES.FORBIDDEN
      )
    }).toEqual({ status: 403, code: AUTH_ERROR_CODES.FORBIDDEN, documented: true })
  })
})
