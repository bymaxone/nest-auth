/**
 * The success bodies the fragment states for the routes that mail a code.
 */

import { SUCCESS_RESPONSES } from './success-responses'

interface Stated {
  content: { 'application/json': { schema: Record<string, unknown> } }
}

const schemaOf = (handler: string, status: string): Record<string, unknown> =>
  (SUCCESS_RESPONSES.get(handler)?.[status] as Stated).content['application/json'].schema

const seconds = expect.objectContaining({ type: 'integer', minimum: 0 })

const codeDelivery = {
  type: 'object',
  required: ['expiresInSeconds', 'resendAvailableInSeconds'],
  properties: {
    expiresInSeconds: seconds,
    resendAvailableInSeconds: expect.objectContaining({
      type: 'integer',
      minimum: 0,
      maximum: 60
    })
  }
}

describe('SUCCESS_RESPONSES', () => {
  // Scenario: the whole table. Expected: the six handlers whose bodies carry these numbers, each
  // at the status its route answers.
  it('states a body for exactly the routes that answer one', () => {
    expect(
      [...SUCCESS_RESPONSES].map(([handler, responses]) => [handler, Object.keys(responses)])
    ).toEqual([
      ['AuthController.register', ['201']],
      ['AuthController.resendVerification', ['200']],
      ['CapabilitiesController.describe', ['200', '304']],
      ['TenantProbeController.probe', ['200']],
      ['AccountDeletionController.deleteAccount', ['202', '204']],
      ['PasswordResetController.forgotPassword', ['200']],
      ['PasswordResetController.resendOtp', ['200']],
      ['PasswordResetController.verifyOtp', ['200']]
    ])
  })

  it.each([
    'AuthController.resendVerification',
    'PasswordResetController.forgotPassword',
    'PasswordResetController.resendOtp'
  ])('%s answers a code delivery', (handler) => {
    expect(schemaOf(handler, '200')).toEqual(codeDelivery)
  })

  // Scenario: a registration. Expected: the delivery under `emailVerification`, which is absent
  // where no verified address is required, so the member is not required.
  it('states the delivery of a registration as an optional member', () => {
    const schema = schemaOf('AuthController.register', '201')

    expect(schema).toEqual({
      type: 'object',
      properties: { emailVerification: expect.objectContaining(codeDelivery) }
    })
  })

  it('states the verified token and its lifetime', () => {
    expect(schemaOf('PasswordResetController.verifyOtp', '200')).toEqual({
      type: 'object',
      required: ['verifiedToken', 'expiresInSeconds'],
      properties: { verifiedToken: { type: 'string' }, expiresInSeconds: seconds }
    })
  })
})
