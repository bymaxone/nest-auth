/**
 * The capabilities calls against the real server controller and service, so the tag rule of the
 * client cannot drift from the `ETag` the server emits: the fetch handed to the client routes each
 * request to `CapabilitiesController.describe` and turns what it sets into a `Response`.
 */

import type { Request } from 'express'

import { resolveOptions } from '../../server/config/resolved-options'
import { CapabilitiesController } from '../../server/controllers/capabilities.controller'
import { AuthCapabilitiesService } from '../../server/services/auth-capabilities.service'
import { createAuthClient } from '../createAuthClient'

/** The service the controller answers from, built when a test asks for it. */
function serviceOf(): AuthCapabilitiesService {
  return new AuthCapabilitiesService(
    resolveOptions({
      jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
      roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
      rateLimit: { clientIpSource: 'peer' }
    }),
    {
      auth: true,
      passwordReset: false,
      mfa: false,
      sessions: false,
      platform: false,
      platformMfa: false,
      invitations: false,
      emailChange: false,
      oauth: false,
      workspaces: false,
      workspaceInvitations: false,
      workspaceAudit: false,
      accountDeletion: false,
      profile: false,
      capabilities: true,
      tenantProbe: true
    }
  )
}

/** What the controller set on the response, for the assertions on the wire. */
interface Served {
  etag: string | undefined
  ifNoneMatch: string | null
}

/** A fetch that serves the controller, and records the tag header it set and the one it received. */
function serveController(controller: CapabilitiesController): Served {
  const served: Served = { etag: undefined, ifNoneMatch: null }
  globalThis.fetch = jest.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    served.ifNoneMatch = headers.get('if-none-match')
    const set = new Headers()
    let status = 200
    const body = controller.describe(
      {
        headers: served.ifNoneMatch === null ? {} : { 'if-none-match': served.ifNoneMatch }
      } as Request,
      {
        setHeader: (name: string, value: string) => {
          set.set(name, value)
          return undefined as never
        },
        status: (code: number) => {
          status = code
          return undefined as never
        }
      }
    )
    served.etag = set.get('etag') ?? undefined
    set.set('content-type', 'application/json')
    return status === 304
      ? new Response(null, { status, headers: set })
      : new Response(JSON.stringify(body), { status, headers: set })
  })
  return served
}

describe('capabilities calls against the server controller', () => {
  const realFetch = globalThis.fetch
  let service: AuthCapabilitiesService
  let controller: CapabilitiesController

  beforeAll(() => {
    service = serviceOf()
    controller = new CapabilitiesController(service)
  })

  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it('reads the value, whose etag is the unquoted form of the ETag header', async () => {
    const served = serveController(controller)
    const value = await createAuthClient({ baseUrl: 'https://api.example.com' }).getCapabilities()
    expect(value).toEqual(service.describeCapabilities())
    expect(value.etag).toMatch(/^[0-9a-f]{64}$/)
    expect(served.etag).toBe(`"${value.etag}"`)
  })

  it('turns the 304 the server answers to its own etag into null, quoting it exactly once', async () => {
    const served = serveController(controller)
    const client = createAuthClient({ baseUrl: 'https://api.example.com' })
    const { etag } = await client.getCapabilities()
    await expect(client.getCapabilitiesIfChanged(etag)).resolves.toBeNull()
    expect(served.ifNoneMatch).toBe(`"${etag}"`)
  })

  it('returns the value when the tag held is not the current one', async () => {
    serveController(controller)
    const client = createAuthClient({ baseUrl: 'https://api.example.com' })
    await expect(client.getCapabilitiesIfChanged('0'.repeat(64))).resolves.toEqual(
      service.describeCapabilities()
    )
  })
})
