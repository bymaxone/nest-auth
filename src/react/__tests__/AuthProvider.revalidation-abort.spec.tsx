/**
 * @jest-environment @stryker-mutator/jest-runner/jest-env/jsdom
 */

/**
 * The revalidation `AuthProvider` runs through `client.getMe`: the request carries a signal that is
 * aborted when the provider unmounts or a newer revalidation starts, an aborted one changes
 * nothing, and an answer for another account ends no follow-up begun for the previous one.
 */

import { act, render, renderHook } from '@testing-library/react'
import { type ReactNode } from 'react'

import type { MfaClient } from '@bymax-one/nest-auth/client'
import type { AuthUserClient } from '@bymax-one/nest-auth/shared'

import { AuthClientError } from '../../shared'
import { AuthProvider } from '../AuthProvider'
import { useAuth } from '../useAuth'
import { useMfa } from '../useMfa'
import { useSession } from '../useSession'

import { createMockClient, MOCK_USER, type MockAuthClient } from './_testHelpers'

const OTHER_USER: AuthUserClient = { ...MOCK_USER, id: 'user-uuid-2', email: 'other@example.test' }

/** A `getMe` answer a test settles by hand, with the signal the provider passed. */
interface Pending {
  signal: AbortSignal
  resolve: (user: AuthUserClient) => void
  reject: (error: unknown) => void
}

/** Makes every `getMe` call after the first wait for the test, and records each one. */
function holdGetMe(client: MockAuthClient): Pending[] {
  const held: Pending[] = []
  client.getMe.mockImplementation(
    (init) =>
      new Promise<AuthUserClient>((resolve, reject) => {
        held.push({ signal: init?.signal as AbortSignal, resolve, reject })
      })
  )
  return held
}

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

/** Mounts a provider whose first probe is held, and returns the session hook beside it. */
async function mountHeld(onSessionExpired = jest.fn()) {
  const client = createMockClient()
  const held = holdGetMe(client)
  const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
    <AuthProvider client={client} onSessionExpired={onSessionExpired} revalidateInterval={0}>
      {children}
    </AuthProvider>
  )
  const hook = renderHook(() => useSession(), { wrapper })
  await flush()
  return { client, held, hook, onSessionExpired }
}

describe('AuthProvider revalidation requests', () => {
  it('passes the request a signal that is not aborted', async () => {
    const { held } = await mountHeld()
    expect(held).toHaveLength(1)
    expect(held[0]?.signal).toBeInstanceOf(AbortSignal)
    expect(held[0]?.signal.aborted).toBe(false)
  })

  it('aborts the request in flight when the provider unmounts', async () => {
    const { held, hook } = await mountHeld()
    hook.unmount()
    expect(held[0]?.signal.aborted).toBe(true)
  })

  it('aborts the request in flight when a newer revalidation starts, and not the newer one', async () => {
    const { held, hook } = await mountHeld()
    await act(async () => {
      void hook.result.current.refresh()
      await Promise.resolve()
    })
    expect(held).toHaveLength(2)
    expect(held[0]?.signal.aborted).toBe(true)
    expect(held[1]?.signal.aborted).toBe(false)
  })

  it('does not signal an expired session for a request that was aborted, nor set an error', async () => {
    const { held, hook, onSessionExpired } = await mountHeld()
    await act(async () => {
      held[0]?.resolve(MOCK_USER)
      await Promise.resolve()
    })
    await flush()
    await act(async () => {
      void hook.result.current.refresh()
      await Promise.resolve()
    })
    await act(async () => {
      void hook.result.current.refresh()
      await Promise.resolve()
    })
    expect(held[1]?.signal.aborted).toBe(true)
    await act(async () => {
      held[1]?.reject(new AuthClientError('expired', 401))
      held[2]?.resolve(MOCK_USER)
      await Promise.resolve()
    })
    await flush()
    expect(onSessionExpired).not.toHaveBeenCalled()
    expect(hook.result.current.status).toBe('authenticated')
    expect(hook.result.current.user).toEqual(MOCK_USER)
  })

  it('drops the answer of a request that was aborted, even a successful one', async () => {
    const { held, hook } = await mountHeld()
    await act(async () => {
      void hook.result.current.refresh()
      await Promise.resolve()
    })
    await act(async () => {
      held[0]?.resolve(OTHER_USER)
      await Promise.resolve()
    })
    await flush()
    expect(hook.result.current.user).toBeNull()
    await act(async () => {
      held[1]?.resolve(MOCK_USER)
      await Promise.resolve()
    })
    await flush()
    expect(hook.result.current.user).toEqual(MOCK_USER)
  })
})

describe('AuthProvider revalidation that answers for another account', () => {
  function mfaClient(): jest.Mocked<MfaClient> {
    return {
      setup: jest.fn(),
      verifyEnable: jest.fn(),
      disable: jest.fn(),
      regenerateRecoveryCodes: jest.fn()
    }
  }

  /** Signs `MOCK_USER` in, starts `verifyEnable` and leaves it waiting, then revalidates as `next`. */
  async function revalidateWhileVerifying(next: AuthUserClient) {
    const client = createMockClient()
    client.getMe.mockResolvedValueOnce(MOCK_USER)
    const mfa = mfaClient()
    let finish: () => void = () => undefined
    mfa.verifyEnable.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)))
    const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
      <AuthProvider client={client} revalidateInterval={0}>
        {children}
      </AuthProvider>
    )
    const hook = renderHook(() => ({ mfa: useMfa(mfa), session: useSession() }), { wrapper })
    await flush()
    let verifying: Promise<void> = Promise.resolve()
    await act(async () => {
      verifying = hook.result.current.mfa.verifyEnable('123456')
      await Promise.resolve()
    })
    client.getMe.mockResolvedValueOnce(next)
    await act(async () => {
      await hook.result.current.session.refresh()
    })
    await act(async () => {
      finish()
      await verifying
    })
    return hook
  }

  it('keeps the new account signed in when a verification begun for the previous one ends', async () => {
    const hook = await revalidateWhileVerifying(OTHER_USER)
    expect(hook.result.current.session.user).toEqual(OTHER_USER)
    expect(hook.result.current.session.status).toBe('authenticated')
  })

  it('still ends the session when the revalidation answers for the same account', async () => {
    const hook = await revalidateWhileVerifying({ ...MOCK_USER, name: 'Renamed' })
    expect(hook.result.current.session.status).toBe('unauthenticated')
  })

  it('ends a verification begun for an account that expired when the same account signs in again', async () => {
    const client = createMockClient()
    client.getMe.mockResolvedValueOnce(MOCK_USER)
    const mfa = mfaClient()
    let finish: () => void = () => undefined
    mfa.verifyEnable.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)))
    const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
      <AuthProvider client={client} revalidateInterval={0}>
        {children}
      </AuthProvider>
    )
    const hook = renderHook(() => ({ mfa: useMfa(mfa), session: useSession() }), { wrapper })
    await flush()
    let verifying: Promise<void> = Promise.resolve()
    await act(async () => {
      verifying = hook.result.current.mfa.verifyEnable('123456')
      await Promise.resolve()
    })
    client.getMe.mockRejectedValueOnce(new AuthClientError('expired', 401))
    await act(async () => {
      await hook.result.current.session.refresh()
    })
    client.getMe.mockResolvedValueOnce(MOCK_USER)
    await act(async () => {
      await hook.result.current.session.refresh()
    })
    await act(async () => {
      finish()
      await verifying
    })
    expect(hook.result.current.session.status).toBe('authenticated')
  })

  it('treats the same user id in another tenant as another account', async () => {
    const hook = await revalidateWhileVerifying({ ...MOCK_USER, tenantId: 'tenant-2' })
    expect(hook.result.current.session.user?.tenantId).toBe('tenant-2')
  })

  it('keeps the next account signed in when a verification begun for an expired one ends', async () => {
    const client = createMockClient()
    client.getMe.mockResolvedValueOnce(MOCK_USER)
    const mfa = mfaClient()
    let finish: () => void = () => undefined
    mfa.verifyEnable.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)))
    const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
      <AuthProvider client={client} revalidateInterval={0}>
        {children}
      </AuthProvider>
    )
    const hook = renderHook(() => ({ mfa: useMfa(mfa), session: useSession() }), { wrapper })
    await flush()
    let verifying: Promise<void> = Promise.resolve()
    await act(async () => {
      verifying = hook.result.current.mfa.verifyEnable('123456')
      await Promise.resolve()
    })
    client.getMe.mockRejectedValueOnce(new AuthClientError('expired', 401))
    await act(async () => {
      await hook.result.current.session.refresh()
    })
    client.getMe.mockResolvedValueOnce(OTHER_USER)
    await act(async () => {
      await hook.result.current.session.refresh()
    })
    await act(async () => {
      finish()
      await verifying
    })
    expect(hook.result.current.session.user).toEqual(OTHER_USER)
    expect(hook.result.current.session.status).toBe('authenticated')
  })
})

/** Mounts a provider whose probe is held and whose logout the test finishes by hand. */
async function mountWithPendingLogout() {
  const client = createMockClient()
  const held = holdGetMe(client)
  const logout = { finish: (): void => undefined }
  client.logout.mockImplementation(() => new Promise<void>((resolve) => (logout.finish = resolve)))
  const wrapper = ({ children }: { children: ReactNode }): ReactNode => (
    <AuthProvider client={client} revalidateInterval={0}>
      {children}
    </AuthProvider>
  )
  const hook = renderHook(() => ({ auth: useAuth(), session: useSession() }), { wrapper })
  await flush()
  return { client, held, logout, hook }
}

/** Begins a logout and leaves it waiting on the server; wrapped so awaiting it does not await the logout. */
async function beginLogout(hook: Awaited<ReturnType<typeof mountWithPendingLogout>>['hook']) {
  let ending: Promise<void> = Promise.resolve()
  await act(async () => {
    ending = hook.result.current.auth.logout()
    await Promise.resolve()
  })
  return { ending }
}

describe('AuthProvider logout that succeeds while no account is shown', () => {
  it('still signs the user out when the mount probe answers before the logout does', async () => {
    const { held, logout, hook } = await mountWithPendingLogout()
    const { ending } = await beginLogout(hook)
    await act(async () => {
      held[0]?.resolve(MOCK_USER)
      await Promise.resolve()
    })
    await act(async () => {
      logout.finish()
      await ending
    })
    expect(hook.result.current.session.status).toBe('unauthenticated')
    expect(hook.result.current.session.user).toBeNull()
  })

  it('still signs the user out when a refresh finds the account before the logout answers', async () => {
    const { held, logout, hook } = await mountWithPendingLogout()
    await act(async () => {
      held[0]?.reject(new AuthClientError('expired', 401))
      await Promise.resolve()
    })
    await flush()
    const { ending } = await beginLogout(hook)
    await act(async () => {
      void hook.result.current.session.refresh()
      await Promise.resolve()
    })
    await act(async () => {
      held[1]?.resolve(MOCK_USER)
      await Promise.resolve()
    })
    await act(async () => {
      logout.finish()
      await ending
    })
    expect(hook.result.current.session.status).toBe('unauthenticated')
    expect(hook.result.current.session.user).toBeNull()
  })

  it('still signs the user out when the probe fails after the logout began and a refresh then finds the account', async () => {
    const { held, logout, hook } = await mountWithPendingLogout()
    const { ending } = await beginLogout(hook)
    await act(async () => {
      held[0]?.reject(new AuthClientError('expired', 401))
      await Promise.resolve()
    })
    await flush()
    await act(async () => {
      void hook.result.current.session.refresh()
      await Promise.resolve()
    })
    await act(async () => {
      held[1]?.resolve(MOCK_USER)
      await Promise.resolve()
    })
    await act(async () => {
      logout.finish()
      await ending
    })
    expect(hook.result.current.session.status).toBe('unauthenticated')
    expect(hook.result.current.session.user).toBeNull()
  })

  it('keeps the account a register established when the mount probe answers afterwards', async () => {
    const { client, held, hook } = await mountWithPendingLogout()
    client.register.mockResolvedValue({
      user: OTHER_USER,
      accessToken: 'token'
    })
    await act(async () => {
      await hook.result.current.auth.register({
        email: 'x@example.test',
        password: 'pw',
        name: 'x'
      })
    })
    await act(async () => {
      held[0]?.resolve(MOCK_USER)
      await Promise.resolve()
    })
    await flush()
    expect(hook.result.current.session.user).toEqual(OTHER_USER)
  })
})

describe('AuthProvider unmount without a request', () => {
  it('unmounts cleanly once the probe has settled', async () => {
    const client = createMockClient()
    client.getMe.mockResolvedValue(MOCK_USER)
    const view = render(
      <AuthProvider client={client} revalidateInterval={0}>
        <div />
      </AuthProvider>
    )
    await flush()
    expect(() => view.unmount()).not.toThrow()
  })
})
