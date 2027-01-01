/**
 * @fileoverview A workspace invitation preview by a service built with no tenant gate: refused in
 * `enforce` before any account or workspace is read, answered as before in the other modes.
 *
 * @layer Test
 */

import { OWNER, build, code, sent } from './__tests__/workspace-invitation-harness'
import { CONTEXT, WORKSPACE_REF } from './__tests__/workspace-service-harness'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'

describe('WorkspaceInvitationService.preview with no tenant gate', () => {
  it('refuses with FEATURE_NOT_CONFIGURED before any repository read in enforce', async () => {
    // Scenario: a real token, tenants.mode 'enforce', no TenantGateService built.
    // Expected: FEATURE_NOT_CONFIGURED; the workspace, inviter and account reads never start.
    const h = build({}, undefined, undefined, 'enforce')
    await h.service.invite(WORKSPACE_REF, OWNER, 'someone@example.com', 'editor', CONTEXT)
    h.workspaces.findById.mockClear()
    h.users.findById.mockClear()
    h.users.findByEmail.mockClear()

    expect(await code(h.service.preview(sent(h).data.inviteToken))).toBe(
      AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
    )

    expect(h.workspaces.findById).not.toHaveBeenCalled()
    expect(h.users.findById).not.toHaveBeenCalled()
    expect(h.users.findByEmail).not.toHaveBeenCalled()
  })

  it.each(['off', 'observe'] as const)(
    'answers the preview with no gate when the mode is %s',
    async (mode) => {
      // Scenario: a real token, no gate, a non-enforce mode.
      // Expected: the preview is answered.
      const h = build({}, undefined, undefined, mode)
      await h.service.invite(WORKSPACE_REF, OWNER, 'someone@example.com', 'editor', CONTEXT)

      await expect(h.service.preview(sent(h).data.inviteToken)).resolves.toMatchObject({
        kind: 'member',
        workspaceName: 'Acme'
      })
    }
  )
})
