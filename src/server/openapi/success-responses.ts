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
