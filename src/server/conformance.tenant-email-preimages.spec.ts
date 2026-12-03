/**
 * @fileoverview Pins the two preimages that join a tenant and an address to the wire contract.
 *
 * @layer Test
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { dashboardLockoutSubject, otpRecordSubject } from './constants/tenant-email-subjects'

const contract = JSON.parse(
  readFileSync(join(__dirname, '..', '..', 'conformance', 'wire-contract.json'), 'utf8')
) as {
  identifierPreimages: { dashboard: string; otpRecord: string }
  hmacKeyDerivation: { vectors: { identifierMessage: string }[] }
}

// Renders a contract template against concrete values, with the byte length computed rather than
// substituted, so a drift on either side turns the test red.
const render = (template: string, tenantId: string): string =>
  (template.split("'")[1] ?? '')
    .replace('{utf8ByteLength(tenantId)}', String(Buffer.byteLength(tenantId, 'utf8')))
    .replace('{tenantId}', tenantId)
    .replace('{email}', 'u@example.com')

describe('tenant and address preimages', () => {
  // Verifies the builders render the templates the contract pins, for a tenant that carries the
  // separator and one that is not ASCII.
  it.each(['T:1', 'açaí'])('renders the contract templates for tenant %s', (tenantId) => {
    const { dashboard, otpRecord } = contract.identifierPreimages

    expect(dashboardLockoutSubject(tenantId, 'u@example.com')).toBe(render(dashboard, tenantId))
    expect(otpRecordSubject(tenantId, 'u@example.com')).toBe(render(otpRecord, tenantId))
  })

  // Verifies the known-answer vector carries the preimage the code builder produces, so rust-auth
  // and this library derive the code record from one message.
  it('matches the known-answer vector', () => {
    expect(otpRecordSubject('tenant-a', 'user@example.com')).toBe(
      contract.hmacKeyDerivation.vectors[0]?.identifierMessage
    )
  })
})
