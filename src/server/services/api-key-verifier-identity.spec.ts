/**
 * @fileoverview `ApiKeyVerifierService.identityOf` against `verify`: the same steps, the same
 * refusals, and no write of the key's last use.
 *
 * @layer Test
 */

import * as apiKeyCrypto from '../crypto/api-key'
import { formatApiKey } from '../crypto/api-key'
import { ApiKeyLastUsedService } from './api-key-last-used.service'
import { ApiKeyVerifierService } from './api-key-verifier.service'
import {
  FakeClock,
  KEY_ID,
  MemoryApiKeyRepository,
  NOW,
  sentinelKey,
  SENTINEL_SECRET,
  makeOptions,
  makeRow
} from './__tests__/api-key-fixtures'

const OTHER_ID = '5a1d9e40-7b3c-4f6a-8c21-0e9d4b6a3f12'
const wrongKey = (): string => formatApiKey('bak', KEY_ID, 'A'.repeat(43))
const unknownKey = (): string => formatApiKey('bak', OTHER_ID, SENTINEL_SECRET)

/** The recorders a case built, shut down after it so none outlives the case. */
const recorders: ApiKeyLastUsedService[] = []

/** Builds a verifier whose last-used recorder is observable. */
function build(rows = [makeRow()]): {
  verifier: ApiKeyVerifierService
  repo: MemoryApiKeyRepository
  recorded: string[]
} {
  const repo = new MemoryApiKeyRepository(rows)
  const recorded: string[] = []
  const options = makeOptions()
  const lastUsed = new ApiKeyLastUsedService(repo, options)
  recorders.push(lastUsed)
  jest.spyOn(lastUsed, 'record').mockImplementation((id: string) => {
    recorded.push(id)
  })
  return {
    verifier: new ApiKeyVerifierService(repo, new FakeClock(), options, lastUsed),
    repo,
    recorded
  }
}

/** The ordered crypto and store steps one call took, observed at their real call sites. */
async function stepsOf(
  header: unknown,
  rows = [makeRow()],
  call: 'verify' | 'identityOf' = 'identityOf'
): Promise<string[]> {
  const { verifier, repo } = build(rows)
  const steps: string[] = []
  const realParse = apiKeyCrypto.parseApiKey
  const realDigest = apiKeyCrypto.apiKeyDigest
  const realMatch = apiKeyCrypto.digestsMatch
  jest.spyOn(apiKeyCrypto, 'parseApiKey').mockImplementation((...a) => {
    steps.push('parse')
    return realParse(...a)
  })
  jest.spyOn(apiKeyCrypto, 'apiKeyDigest').mockImplementation((...a) => {
    steps.push('digest')
    return realDigest(...a)
  })
  jest.spyOn(apiKeyCrypto, 'digestsMatch').mockImplementation((...a) => {
    steps.push('compare')
    return realMatch(...a)
  })
  const realFind = repo.findById.bind(repo)
  jest.spyOn(repo, 'findById').mockImplementation(async (id) => {
    steps.push('lookup')
    return realFind(id)
  })
  try {
    await (call === 'verify' ? verifier.verify(header) : verifier.identityOf(header))
  } finally {
    jest.restoreAllMocks()
  }
  return steps
}

describe('ApiKeyVerifierService.identityOf', () => {
  afterEach(async () => {
    jest.restoreAllMocks()
    for (const recorder of recorders.splice(0)) await recorder.onApplicationShutdown()
  })

  it('names the key and its tenant for a valid key', async () => {
    const { verifier } = build([makeRow({ tenantId: 'acme' })])
    await expect(verifier.identityOf(sentinelKey())).resolves.toEqual({
      tenantId: 'acme',
      keyId: KEY_ID
    })
  })

  it('reports a null tenant for an installation-level key', async () => {
    const { verifier } = build([makeRow()])
    await expect(verifier.identityOf(sentinelKey())).resolves.toEqual({
      tenantId: null,
      keyId: KEY_ID
    })
  })

  it.each([
    ['missing', undefined],
    ['malformed', 'not-a-key'],
    ['unknown', unknownKey()],
    ['wrong secret', wrongKey()]
  ])('names nobody for a %s key', async (_name, header) => {
    const { verifier } = build()
    await expect(verifier.identityOf(header)).resolves.toBeNull()
  })

  it('names nobody for a revoked key', async () => {
    const { verifier } = build([makeRow({ revokedAt: new Date(NOW.getTime() - 1000) })])
    await expect(verifier.identityOf(sentinelKey())).resolves.toBeNull()
  })

  it('names nobody for an expired key', async () => {
    const { verifier } = build([makeRow({ expiresAt: new Date(NOW.getTime() - 1000) })])
    await expect(verifier.identityOf(sentinelKey())).resolves.toBeNull()
  })

  it('records no use for a valid key, where verify does', async () => {
    const inspected = build()
    await inspected.verifier.identityOf(sentinelKey())
    expect(inspected.recorded).toEqual([])
    const verified = build()
    await verified.verifier.verify(sentinelKey())
    expect(verified.recorded).toEqual([KEY_ID])
  })

  it('returns only the key id and the tenant, never the digest or the secret', async () => {
    const { verifier } = build([makeRow({ tenantId: 'acme' })])
    const result = await verifier.identityOf(sentinelKey())
    expect(Object.keys(result ?? {}).sort()).toEqual(['keyId', 'tenantId'])
    const text = JSON.stringify(result)
    expect(text).not.toContain(SENTINEL_SECRET)
    expect(text).not.toContain(makeRow().digest)
  })

  it.each([
    ['unknown', unknownKey()],
    ['wrong secret', wrongKey()],
    ['malformed', 'not-a-key'],
    ['missing', undefined],
    ['valid', sentinelKey()]
  ])('takes the same steps as verify for a %s key', async (_name, header) => {
    expect(await stepsOf(header, [makeRow()], 'identityOf')).toEqual(
      await stepsOf(header, [makeRow()], 'verify')
    )
  })

  it('takes the same steps for an unknown key as for a wrong one', async () => {
    expect(await stepsOf(unknownKey())).toEqual(await stepsOf(wrongKey()))
  })

  it('lets a store fault propagate', async () => {
    const { verifier, repo } = build()
    jest.spyOn(repo, 'findById').mockRejectedValue(new Error('store down'))
    await expect(verifier.identityOf(sentinelKey())).rejects.toThrow('store down')
  })
})
