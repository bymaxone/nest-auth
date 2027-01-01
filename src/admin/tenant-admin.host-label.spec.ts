/**
 * @fileoverview Where `xn--` is refused in a tenant's host label, and where it is not.
 *
 * @layer Test
 */

import { NEW_TENANT, PLATFORM, harness } from '../__tests__/tenant-admin.fixtures'

describe('TenantAdminActions — the punycode prefix', () => {
  // Scenario: `xn--` is refused only as the start of a label. Expected: a label that holds it later in the
  // name is accepted, and so is a custom domain whose own first label is punycode, on a create and on an update.
  it('accepts a label that holds xn-- after its start, and a punycode custom domain', async () => {
    const h = harness()
    const domains = ['xn--bcher-kva.example']

    await expect(
      h.service.createTenant({ ...NEW_TENANT, hostLabel: 'a-xn--b', domains }, PLATFORM)
    ).resolves.toMatchObject({ hostLabel: 'a-xn--b', domains })
    await expect(
      h.service.updateTenant(
        'acme-id',
        1,
        { hostLabel: 'b-xn--c', domains: ['xn--mnchen-3ya.example'] },
        PLATFORM
      )
    ).resolves.toMatchObject({ hostLabel: 'b-xn--c', domains: ['xn--mnchen-3ya.example'] })
  })
})
