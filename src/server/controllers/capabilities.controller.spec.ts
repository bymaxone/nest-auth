/**
 * @fileoverview Tests for CapabilitiesController: the cache headers, the conditional answer, and
 * the route's metadata.
 *
 * @layer Test
 */

import { RequestMethod } from '@nestjs/common'
import {
  GUARDS_METADATA,
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  PATH_METADATA
} from '@nestjs/common/constants'
import type { Request, Response } from 'express'

import type { AuthCapabilities } from '../../shared/types/capabilities.types'
import { IS_PUBLIC_KEY } from '../decorators/public.decorator'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { RequestEncodingGuard } from '../guards/request-encoding.guard'
import { NoStoreInterceptor } from '../interceptors/no-store.interceptor'
import { resolveOptions } from '../config/resolved-options'
import { AuthCapabilitiesService } from '../services/auth-capabilities.service'
import { CapabilitiesController } from './capabilities.controller'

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

function build(service: AuthCapabilitiesService): {
  describe: (header?: string) => {
    result: AuthCapabilities | undefined
    res: jest.Mocked<Pick<Response, 'setHeader' | 'status'>>
  }
} {
  const controller = new CapabilitiesController(service)
  return {
    describe: (header) => {
      const req = { headers: header === undefined ? {} : { 'if-none-match': header } } as Request
      const res: jest.Mocked<Pick<Response, 'setHeader' | 'status'>> = {
        setHeader: jest.fn(),
        status: jest.fn()
      }
      return { result: controller.describe(req, res), res }
    }
  }
}

describe('CapabilitiesController', () => {
  let service: AuthCapabilitiesService
  let value: AuthCapabilities
  let tag: string

  beforeAll(() => {
    service = serviceOf()
    value = service.describeCapabilities()
    tag = `"${value.etag}"`
  })

  it('answers the value with its cache headers when the request is not conditional', () => {
    const { result, res } = build(service).describe()

    expect(result).toBe(value)
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'public, max-age=300')
    expect(res.setHeader).toHaveBeenCalledWith('ETag', tag)
    expect(res.status).not.toHaveBeenCalled()
  })

  it.each([
    ['the strong tag', (t: string) => t],
    ['the weak tag', (t: string) => `W/${t}`],
    ['a list holding it', (t: string) => `"x",${t}`],
    ['a list holding it, with spaces', (t: string) => `"x" ,  ${t}`],
    ['a list holding its weak form', (t: string) => `"x", W/${t}`],
    ['the wildcard', () => '*']
  ])('answers 304 with no body to %s', (_name, headerOf) => {
    const { result, res } = build(service).describe(headerOf(tag))

    expect(result).toBeUndefined()
    expect(res.status).toHaveBeenCalledWith(304)
    expect(res.setHeader).toHaveBeenCalledWith('ETag', tag)
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'public, max-age=300')
  })

  it.each([
    ['a stale tag', () => '"stale"'],
    ['the tag without its quotes', () => 'abc123'],
    ['a weak marker in the middle', (t: string) => `"x"W/${t}`],
    ['an empty header', () => ''],
    ['a lowercase weak marker', (t: string) => `w/${t}`]
  ])('answers the value to %s', (_name, headerOf) => {
    const { result, res } = build(service).describe(headerOf(tag))

    expect(result).toBe(value)
    expect(res.status).not.toHaveBeenCalled()
  })

  describe('its route', () => {
    const handler = CapabilitiesController.prototype.describe

    it('is GET capabilities, public, and guarded in the library order', () => {
      expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.GET)
      expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('capabilities')
      expect(Reflect.getMetadata(IS_PUBLIC_KEY, handler)).toBe(true)
      expect(Reflect.getMetadata(GUARDS_METADATA, CapabilitiesController)).toEqual([
        RequestEncodingGuard,
        AuthRateLimitGuard
      ])
    })

    it('is the one controller that does not apply no-store', () => {
      const interceptors = Reflect.getMetadata(
        INTERCEPTORS_METADATA,
        CapabilitiesController
      ) as unknown[]

      expect(interceptors).not.toContain(NoStoreInterceptor)
    })
  })
})
