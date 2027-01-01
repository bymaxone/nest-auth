/**
 * @fileoverview The success response the fragment states for `GET capabilities`: the whole body,
 * member by member, and the `304` a conditional request is answered with.
 *
 * @layer Test
 */

import { SUCCESS_RESPONSES } from './success-responses'

const nullableSeconds = { type: ['integer', 'null'], minimum: 0 }
const flag = { type: 'object', required: ['enabled'], properties: { enabled: { type: 'boolean' } } }

const REQUIRED_MEMBERS = [
  'schemaVersion',
  'etag',
  'tokenDelivery',
  'registration',
  'emailVerification',
  'password',
  'passwordReset',
  'passwordChange',
  'mfa',
  'sessions',
  'emailChange',
  'accountDeletion',
  'oauth',
  'invitations',
  'workspaces',
  'profile',
  'preferences',
  'tenants',
  'routePrefix'
]

const PROPERTIES = {
  schemaVersion: { type: 'integer', enum: [1] },
  etag: { type: 'string', description: 'The value of the `ETag` header, without its quotes.' },
  tokenDelivery: { type: 'string', enum: ['cookie', 'bearer', 'both'] },
  registration: {
    type: 'object',
    required: ['enabled', 'mode'],
    properties: {
      enabled: { type: 'boolean' },
      mode: { type: ['string', 'null'], enum: ['open', 'invitation-only', null] }
    }
  },
  emailVerification: {
    type: 'object',
    required: ['enabled', 'required', 'otpLength', 'otpTtlSeconds', 'resendCooldownSeconds'],
    properties: {
      enabled: { type: 'boolean' },
      required: { type: ['boolean', 'null'] },
      otpLength: { type: ['integer', 'null'], enum: [6, null] },
      otpTtlSeconds: nullableSeconds,
      resendCooldownSeconds: nullableSeconds
    }
  },
  password: {
    type: 'object',
    required: ['minLength', 'maxLength'],
    properties: { minLength: { type: 'integer' }, maxLength: { type: 'integer', enum: [128] } }
  },
  passwordReset: {
    type: 'object',
    required: ['enabled', 'method', 'otpLength', 'ttlSeconds', 'resendCooldownSeconds'],
    properties: {
      enabled: { type: 'boolean' },
      method: { type: 'string', enum: ['token', 'otp'] },
      otpLength: { type: ['integer', 'null'] },
      ttlSeconds: { type: 'integer', minimum: 0 },
      resendCooldownSeconds: { type: 'integer', minimum: 0 }
    }
  },
  passwordChange: flag,
  mfa: {
    type: 'object',
    required: ['enabled', 'recoveryCodeCount'],
    properties: { enabled: { type: 'boolean' }, recoveryCodeCount: { type: ['integer', 'null'] } }
  },
  sessions: flag,
  emailChange: flag,
  accountDeletion: flag,
  oauth: {
    type: 'object',
    required: ['redirectProviders', 'idTokenProviders'],
    properties: {
      redirectProviders: { type: 'array', items: { type: 'string', enum: ['google'] } },
      idTokenProviders: { type: 'array', items: { type: 'string', enum: ['google', 'apple'] } }
    }
  },
  invitations: flag,
  workspaces: {
    type: 'object',
    required: ['enabled', 'invitations', 'roles', 'ownerRole', 'deletionGraceDays'],
    properties: {
      enabled: { type: 'boolean' },
      invitations: { type: 'boolean' },
      roles: { type: ['array', 'null'], items: { type: 'string' } },
      ownerRole: { type: ['string', 'null'] },
      deletionGraceDays: { type: ['integer', 'null'] }
    }
  },
  profile: flag,
  preferences: flag,
  tenants: {
    type: 'object',
    required: ['registry'],
    properties: { registry: { type: 'boolean' } }
  },
  routePrefix: { type: 'string' }
}

describe('SUCCESS_RESPONSES — capabilities', () => {
  // Scenario: the whole stated body. Expected: every member named, typed and required exactly as
  // the service answers it, so a client generated from the document cannot drift from the wire.
  it('states the 200 body member by member', () => {
    expect(SUCCESS_RESPONSES.get('CapabilitiesController.describe')?.['200']).toEqual({
      description: 'What this deployment offers, the same for every caller.',
      content: {
        'application/json': {
          schema: { type: 'object', required: REQUIRED_MEMBERS, properties: PROPERTIES }
        }
      }
    })
  })

  it('states the 304 a conditional request is answered with', () => {
    expect(SUCCESS_RESPONSES.get('CapabilitiesController.describe')?.['304']).toEqual({
      description: 'The caller already holds the current value (`If-None-Match`).'
    })
  })
})
