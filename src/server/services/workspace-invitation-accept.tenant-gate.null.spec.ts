/**
 * @fileoverview Accepting a workspace invitation through a service built with no tenant gate:
 * refused in `enforce` with the invitation untouched, admitted in the other modes.
 *
 * @layer Test
 */

import {
  CALLER,
  REQUEST,
  SIGNUP,
  TOKEN,
  build,
  code,
  seed
} from './__tests__/workspace-invitation-accept-harness'
import { CONTEXT, WORKSPACE_REF } from './__tests__/workspace-service-harness'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'

describe('WorkspaceInvitationAcceptService with no tenant gate', () => {
  describe('accept', () => {
    it('refuses with FEATURE_NOT_CONFIGURED and leaves the invitation untouched in enforce', async () => {
      // Scenario: a valid invitation, tenants.mode 'enforce', no TenantGateService built.
      // Expected: FEATURE_NOT_CONFIGURED; no account read, no membership written, record still stored.
      const h = build(false, {}, {}, null, null, 'enforce')
      await seed(h)

      expect(await code(h.service.accept(CALLER, TOKEN, CONTEXT))).toBe(
        AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
      )

      expect(h.users.findById).not.toHaveBeenCalled()
      expect(h.memberships.create).not.toHaveBeenCalled()
      expect(await h.store.pending(WORKSPACE_REF)).toHaveLength(1)
    })

    it.each(['off', 'observe'] as const)(
      'joins the workspace with no gate when the mode is %s',
      async (mode) => {
        // Scenario: a valid invitation, no gate, a non-enforce mode.
        // Expected: the acceptance goes through and the membership is written.
        const h = build(false, {}, {}, null, null, mode)
        await seed(h)

        await expect(h.service.accept(CALLER, TOKEN, CONTEXT)).resolves.toEqual({
          workspaceId: 'w1',
          role: 'viewer'
        })

        expect(h.memberships.create).toHaveBeenCalledTimes(1)
      }
    )
  })

  describe('acceptSignup', () => {
    it('refuses with FEATURE_NOT_CONFIGURED and writes nothing in enforce', async () => {
      // Scenario: a valid invitation, tenants.mode 'enforce', no TenantGateService built.
      // Expected: FEATURE_NOT_CONFIGURED; no account created, no membership, record still stored.
      const h = build(true, {}, {}, null, null, 'enforce')
      await seed(h)

      expect(await code(h.service.acceptSignup(SIGNUP, REQUEST))).toBe(
        AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
      )

      expect(h.users.create).not.toHaveBeenCalled()
      expect(h.memberships.create).not.toHaveBeenCalled()
      expect(await h.store.pending(WORKSPACE_REF)).toHaveLength(1)
    })

    it.each(['off', 'observe'] as const)(
      'creates the account with no gate when the mode is %s',
      async (mode) => {
        // Scenario: a valid invitation, no gate, a non-enforce mode.
        // Expected: the signup goes through and the account is created.
        const h = build(true, {}, {}, null, null, mode)
        await seed(h)

        await h.service.acceptSignup(SIGNUP, REQUEST)

        expect(h.users.create).toHaveBeenCalledTimes(1)
      }
    )
  })
})
