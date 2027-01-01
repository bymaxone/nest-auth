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

/** What a scripted source saw: how often it was asked for a chunk, and whether it was cancelled. */
interface SourceLog {
  pulls: number
  cancelled: boolean
}

/**
 * A response whose stream hands out `chunks` one per read and then fails when `fail` is set and
 * otherwise ends. With `highWaterMark: 0` the source is asked only when the reader reads.
 */
function scripted(chunks: string[], options: { fail?: boolean } = {}): [Response, SourceLog] {
  const log: SourceLog = { pulls: 0, cancelled: false }
  const encoded = chunks.map((chunk) => new TextEncoder().encode(chunk))
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        const next = encoded[log.pulls]
        log.pulls += 1
        if (next !== undefined) controller.enqueue(next)
        else if (options.fail === true) throw new Error('connection reset')
        else controller.close()
      },
      cancel() {
        log.cancelled = true
      }
    },
    { highWaterMark: 0 }
  )
  return [new Response(body), log]
}

const SUSPENDED = JSON.stringify({ error: { code: AUTH_ERROR_CODES.TENANT_SUSPENDED } })

describe('readLibraryErrorCode — the bound and the release of the source', () => {
  it('asks the source once for a first chunk of exactly the bound, and cancels it', async () => {
    const [response, log] = scripted([SUSPENDED.padEnd(4096, ' ')])

    await expect(readLibraryErrorCode(response)).resolves.toBe(AUTH_ERROR_CODES.TENANT_SUSPENDED)
    expect(log.pulls).toBe(1)
    expect(log.cancelled).toBe(true)
  })

  it('cancels a source that is still open when the read stops at the bound', async () => {
    const [response, log] = scripted([SUSPENDED.padEnd(5000, ' ')])

    await readLibraryErrorCode(response)

    expect(log.cancelled).toBe(true)
  })

  it('returns the code of an envelope split over two chunks', async () => {
    const half = Math.floor(SUSPENDED.length / 2)
    const [response] = scripted([SUSPENDED.slice(0, half), SUSPENDED.slice(half)])

    await expect(readLibraryErrorCode(response)).resolves.toBe(AUTH_ERROR_CODES.TENANT_SUSPENDED)
  })

  it('returns null when a read fails after a complete envelope was read', async () => {
    const [response] = scripted([SUSPENDED], { fail: true })

    await expect(readLibraryErrorCode(response)).resolves.toBeNull()
  })
})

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
