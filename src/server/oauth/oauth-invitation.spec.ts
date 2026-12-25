import { AuthException } from '../errors/auth-exception'
import type { HookContext } from '../interfaces/auth-hooks.interface'
import type { AuthUser } from '../interfaces/user-repository.interface'
import { reopenInvitation, vetInvitation, type InvitationAccepts } from './oauth-invitation'

const HASH = 'c'.repeat(64)
const USER = { id: 'user-1', tenantId: 'tenant-1', email: 'a@example.com' } as AuthUser
const CONTEXT = { plane: 'dashboard', tenantId: 'tenant-1' } as HookContext

const accepts = {
  prepareOAuth: jest.fn(),
  judgeNewAccount: jest.fn(),
  completeOAuth: jest.fn(),
  announceCreated: jest.fn()
} satisfies Record<keyof InvitationAccepts, jest.Mock>

const PROFILE = {
  provider: 'google',
  providerId: 'g-1',
  email: 'a@example.com',
  emailVerified: true,
  name: 'A'
}

describe('oauth invitation', () => {
  beforeEach(() => {
    jest.resetAllMocks()
    accepts.prepareOAuth.mockResolvedValue({ tokenHash: HASH })
    accepts.judgeNewAccount.mockResolvedValue(true)
    accepts.completeOAuth.mockResolvedValue(undefined)
  })

  describe('vetInvitation().state', () => {
    it('holds the hash and that the host was not asked, until it is', async () => {
      const pending = await vetInvitation(
        accepts as unknown as InvitationAccepts,
        { provider: 'google', tenantId: 'tenant-1', codeVerifier: 'v', workspaceInvitation: HASH },
        PROFILE
      )

      expect(pending?.state()).toEqual({ hash: HASH, hostAsked: false })

      await pending?.judgeNewAccount({ email: 'a@example.com', name: 'A' }, CONTEXT)

      expect(pending?.state()).toEqual({ hash: HASH, hostAsked: true })
    })

    it('completes with what the host was asked, read when it runs', async () => {
      const pending = await vetInvitation(
        accepts as unknown as InvitationAccepts,
        { provider: 'google', tenantId: 'tenant-1', codeVerifier: 'v', workspaceInvitation: HASH },
        PROFILE
      )
      await pending?.judgeNewAccount({ email: 'a@example.com', name: 'A' }, CONTEXT)

      await pending?.complete(USER, false, CONTEXT)

      expect(accepts.completeOAuth).toHaveBeenCalledWith({ tokenHash: HASH }, USER, CONTEXT, true)
    })
  })

  describe('reopenInvitation', () => {
    it('refuses when workspaces are not enabled', () => {
      expect(() => reopenInvitation(null, { hash: HASH, hostAsked: false })).toThrow(AuthException)
    })

    it('offers complete and nothing that could ask the host again', () => {
      const reopened = reopenInvitation(accepts as unknown as InvitationAccepts, {
        hash: HASH,
        hostAsked: true
      })

      expect(Object.keys(reopened)).toEqual(['complete'])
    })

    it.each([true, false])('completes by the hash with hostAsked %s', async (hostAsked) => {
      const reopened = reopenInvitation(accepts as unknown as InvitationAccepts, {
        hash: HASH,
        hostAsked
      })

      await reopened.complete(USER, false, CONTEXT)

      expect(accepts.prepareOAuth).not.toHaveBeenCalled()
      expect(accepts.completeOAuth).toHaveBeenCalledWith(
        { tokenHash: HASH },
        USER,
        CONTEXT,
        hostAsked
      )
    })

    it('announces an account the flow created once the session is open, and only then', async () => {
      const reopened = reopenInvitation(accepts as unknown as InvitationAccepts, {
        hash: HASH,
        hostAsked: false
      })

      const announce = await reopened.complete(USER, true, CONTEXT)
      expect(accepts.announceCreated).not.toHaveBeenCalled()
      announce()

      expect(accepts.announceCreated).toHaveBeenCalledTimes(1)
    })

    it('announces nothing for an account that existed', async () => {
      const reopened = reopenInvitation(accepts as unknown as InvitationAccepts, {
        hash: HASH,
        hostAsked: false
      })

      const announce = await reopened.complete(USER, false, CONTEXT)
      announce()

      expect(accepts.announceCreated).not.toHaveBeenCalled()
    })

    it('lets a refusal of completeOAuth through', async () => {
      accepts.completeOAuth.mockRejectedValue(
        new AuthException('auth.invalid_invitation_token' as never)
      )
      const reopened = reopenInvitation(accepts as unknown as InvitationAccepts, {
        hash: HASH,
        hostAsked: false
      })

      await expect(reopened.complete(USER, false, CONTEXT)).rejects.toBeInstanceOf(AuthException)
    })
  })
})
