/**
 * @fileoverview Pins that a host can implement the optional repository listing and call the
 * service's list from the package entry alone, without reconstructing any of its types.
 *
 * @layer Test
 */

import {
  type ApiKeyListQuery,
  type ApiKeyListState,
  type ApiKeyPage,
  type ApiKeyState,
  type AuthApiKey,
  type AuthApiKeySummary,
  type IApiKeyRepository,
  type ListApiKeysParams
} from './index'

describe('API key listing types as the package exports them', () => {
  // The assertions are the type annotations: this file fails to compile if any of these names is
  // missing from the entry, or if the pieces no longer fit together.
  it('lets a host type a list call, its repository query and the page it returns', () => {
    const state: ApiKeyListState = 'all'
    const concrete: ApiKeyState = 'revoked'
    const params: ListApiKeysParams = { state, label: 'ci', limit: 10 }
    const query: ApiKeyListQuery = { state: concrete, now: new Date(0), limit: params.limit ?? 25 }
    const list: NonNullable<IApiKeyRepository['list']> = (q): Promise<ApiKeyPage<AuthApiKey>> =>
      Promise.resolve({ items: [], nextCursor: q.cursor ?? null })
    const summaries: ApiKeyPage<AuthApiKeySummary> = { items: [], nextCursor: null }

    expect(query.state).toBe('revoked')
    expect(summaries.nextCursor).toBeNull()
    expect(typeof list).toBe('function')
  })
})
