/**
 * @fileoverview The hooks reference against a real Nest container: a token no provider binds, a read
 * made while the host's hooks are still being built, and a read made before the application has
 * bootstrapped.
 *
 * @layer Test
 */

import { Injectable } from '@nestjs/common'
import type { OnModuleInit } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import { BYMAX_AUTH_HOOKS } from '../bymax-auth.constants'
import type { IAuthHooks } from '../interfaces/auth-hooks.interface'
import { AuthHooksRef } from './auth-hooks-ref'

const PROBE = Symbol('PROBE')

describe('AuthHooksRef in a real container', () => {
  // Scenario: no provider binds the token. Expected: the read answers null, so a rename of the
  // error Nest raises for an unbound token fails here.
  it('answers null when nothing binds the token', async () => {
    const moduleRef = await Test.createTestingModule({ providers: [AuthHooksRef] }).compile()
    await moduleRef.init()

    expect(moduleRef.get(AuthHooksRef).get()).toBeNull()
    await moduleRef.close()
  })

  // Scenario: a service reads the hooks in onModuleInit, before the application has bootstrapped.
  // Expected: it receives the host's instance.
  it('returns the host instance to a read made in onModuleInit', async () => {
    const hooks: IAuthHooks = {}
    let seen: IAuthHooks | null = null

    @Injectable()
    class Reader implements OnModuleInit {
      constructor(private readonly ref: AuthHooksRef) {}
      onModuleInit(): void {
        seen = this.ref.get()
      }
    }

    const moduleRef = await Test.createTestingModule({
      providers: [AuthHooksRef, Reader, { provide: BYMAX_AUTH_HOOKS, useValue: hooks }]
    }).compile()
    await moduleRef.init()

    expect(seen).toBe(hooks)
    await moduleRef.close()
  })

  // Scenario: a factory calls the reference while an async hooks factory is still pending.
  // Expected: the read throws that the hooks are not ready, instead of answering null (no hooks).
  it('refuses a read made while the hooks factory is pending', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const hooks: IAuthHooks = {}

    const moduleRef = await Test.createTestingModule({
      providers: [
        AuthHooksRef,
        {
          provide: BYMAX_AUTH_HOOKS,
          useFactory: async (): Promise<IAuthHooks> => {
            await gate
            return hooks
          }
        },
        {
          provide: PROBE,
          inject: [AuthHooksRef],
          useFactory: (ref: AuthHooksRef): unknown => {
            try {
              return ref.get()
            } catch (error: unknown) {
              return error
            } finally {
              release()
            }
          }
        }
      ]
    }).compile()
    await moduleRef.init()

    expect(moduleRef.get<unknown>(PROBE)).toEqual(
      expect.objectContaining({ message: expect.stringMatching(/BYMAX_AUTH_HOOKS is not ready/) })
    )
    expect(moduleRef.get(AuthHooksRef).get()).toBe(hooks)
    await moduleRef.close()
  })
})
