/**
 * @fileoverview The success bodies of the routes that mail a code.
 *
 * Their handlers return interfaces, which a document built from the controllers cannot read, so
 * the fragment states them. Each schema names the members it knows and closes nothing: a
 * registration also carries the account and its tokens.
 *
 * @layer OpenAPI
 */

const SECONDS = { type: 'integer', minimum: 0 }
const NULLABLE_SECONDS = { type: ['integer', 'null'], minimum: 0 }

/** Schema of `CodeDelivery`. */
const CODE_DELIVERY = {
  type: 'object',
  required: ['expiresInSeconds', 'resendAvailableInSeconds'],
  properties: {
    expiresInSeconds: {
      ...SECONDS,
      description: 'Configured lifetime of a code or link, in seconds. Not the time one has left.'
    },
    resendAvailableInSeconds: {
      ...SECONDS,
      maximum: 60,
      description:
        'The cooldown between two requests for a code, in seconds, never the time left. It does not say that a message was sent.'
    }
  }
}

const json = (
  status: string,
  description: string,
  schema: object
): Readonly<Record<string, object>> => ({
  [status]: { description, content: { 'application/json': { schema } } }
})

const delivery = json(
  '200',
  'The same answer whether or not the address has an account.',
  CODE_DELIVERY
)

const FLAG = { type: 'object', required: ['enabled'], properties: { enabled: { type: 'boolean' } } }

/** Schema of `AuthCapabilities`: the members a client may rely on, each named and none invented. */
const CAPABILITIES = {
  type: 'object',
  required: [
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
  ],
  properties: {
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
        otpTtlSeconds: NULLABLE_SECONDS,
        resendCooldownSeconds: NULLABLE_SECONDS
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
        ttlSeconds: SECONDS,
        resendCooldownSeconds: SECONDS
      }
    },
    passwordChange: FLAG,
    mfa: {
      type: 'object',
      required: ['enabled', 'recoveryCodeCount'],
      properties: { enabled: { type: 'boolean' }, recoveryCodeCount: { type: ['integer', 'null'] } }
    },
    sessions: FLAG,
    emailChange: FLAG,
    accountDeletion: FLAG,
    oauth: {
      type: 'object',
      required: ['redirectProviders', 'idTokenProviders'],
      properties: {
        redirectProviders: { type: 'array', items: { type: 'string', enum: ['google'] } },
        idTokenProviders: { type: 'array', items: { type: 'string', enum: ['google', 'apple'] } }
      }
    },
    invitations: FLAG,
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
    profile: FLAG,
    preferences: FLAG,
    tenants: {
      type: 'object',
      required: ['registry'],
      properties: { registry: { type: 'boolean' } }
    },
    routePrefix: { type: 'string' }
  }
}

/** Success responses by handler identity; a handler absent here states none. */
export const SUCCESS_RESPONSES: ReadonlyMap<string, Readonly<Record<string, object>>> = new Map([
  [
    'AuthController.register',
    json('201', 'The account and its tokens.', {
      type: 'object',
      properties: {
        emailVerification: {
          ...CODE_DELIVERY,
          description: 'Present when the deployment requires a verified address.'
        }
      }
    })
  ],
  ['AuthController.resendVerification', delivery],
  [
    'CapabilitiesController.describe',
    {
      ...json('200', 'What this deployment offers, the same for every caller.', CAPABILITIES),
      '304': { description: 'The caller already holds the current value (`If-None-Match`).' }
    }
  ],
  [
    'TenantProbeController.probe',
    json('200', 'Whether a tenant owns the host, whatever its status.', {
      type: 'object',
      required: ['exists'],
      properties: { exists: { type: 'boolean' } }
    })
  ],
  [
    'AccountDeletionController.deleteAccount',
    {
      '204': { description: 'The account was deleted at once (`accountDeletion.graceDays` is 0).' },
      ...json('202', 'The deletion is scheduled; every session has ended.', {
        type: 'object',
        required: ['deleteAfter'],
        properties: {
          deleteAfter: {
            type: 'string',
            format: 'date-time',
            description: 'When the deletion becomes final unless it is cancelled before.'
          }
        }
      })
    }
  ],
  ['PasswordResetController.forgotPassword', delivery],
  ['PasswordResetController.resendOtp', delivery],
  [
    'PasswordResetController.verifyOtp',
    json('200', 'The code was right.', {
      type: 'object',
      required: ['verifiedToken', 'expiresInSeconds'],
      properties: {
        verifiedToken: { type: 'string' },
        expiresInSeconds: { ...SECONDS, description: 'Lifetime of the verified token.' }
      }
    })
  ]
])
