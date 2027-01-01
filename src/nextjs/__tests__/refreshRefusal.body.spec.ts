/**
 * @fileoverview How the library error code of a refused refresh is read from a body whose stream
 * fails: a failed read yields no code, a refused release still yields the code, and nothing rejects.
 * @layer nextjs
 */

import { AUTH_ERROR_CODES } from '@bymax-one/nest-auth/shared'

import { readLibraryErrorCode } from '../helpers/refreshRefusal'

/**
 * A response whose stream is still open after the bounded read, so `cancel` reaches the source,
 * and whose source refuses it. The envelope is padded with spaces past the read bound.
 */
function stubbornResponse(envelope: string): Response {
  const chunk = new TextEncoder().encode(envelope.padEnd(8192, ' '))
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(chunk)
    },
    cancel() {
      throw new Error('already closed')
    }
  })
  return new Response(body)
}

/** A response whose stream fails on the first read. */
function brokenResponse(): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      pull() {
        throw new Error('connection reset')
      }
    })
  )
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
