/**
 * @fileoverview How the library error code of a refused refresh is read from a body whose stream
 * fails: a failed read yields no code, a refused release still yields the code, and nothing rejects.
 * @layer nextjs
 */

import { AUTH_ERROR_CODES } from '@bymax-one/nest-auth/shared'

import { readLibraryErrorCode } from '../helpers/refreshRefusal'

/** A response whose body yields `text` once and whose `cancel` rejects. */
function stubbornResponse(text: string): Response {
  const chunk = new TextEncoder().encode(text)
  let sent = false
  const reader = {
    read: (): Promise<ReadableStreamReadResult<Uint8Array>> => {
      if (sent) return Promise.resolve({ done: true, value: undefined })
      sent = true
      return Promise.resolve({ done: false, value: chunk })
    },
    cancel: (): Promise<void> => Promise.reject(new Error('already closed'))
  }
  return { body: { getReader: () => reader } } as unknown as Response
}

/** A response whose body fails on the first read. */
function brokenResponse(): Response {
  const reader = {
    read: (): Promise<never> => Promise.reject(new Error('connection reset')),
    cancel: (): Promise<void> => Promise.resolve()
  }
  return { body: { getReader: () => reader } } as unknown as Response
}

describe('readLibraryErrorCode — a body that fails to read', () => {
  it('returns null and does not reject', async () => {
    await expect(readLibraryErrorCode(brokenResponse())).resolves.toBeNull()
  })
})

describe('readLibraryErrorCode — a body that cannot be cancelled', () => {
  it('returns the code and does not reject', async () => {
    const body = JSON.stringify({ error: { code: AUTH_ERROR_CODES.TENANT_SUSPENDED } })

    await expect(readLibraryErrorCode(stubbornResponse(body))).resolves.toBe(
      AUTH_ERROR_CODES.TENANT_SUSPENDED
    )
  })
})
