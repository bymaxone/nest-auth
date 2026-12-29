/**
 * @fileoverview Every way an identifier reaches a hash or a Redis key refuses an unpaired
 * surrogate, which has no UTF-8 form and would share the key of U+FFFD.
 *
 * Each family of caller gets the same three cases: a lone high surrogate and a lone low one are
 * refused, and the replacement character itself is accepted, because refusing it would turn away
 * a tenant that is legitimately named with it.
 *
 * @layer Test
 */

import { IsEmail, IsString } from 'class-validator'
import type { Request } from 'express'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { assertValidSub, assertValidTenantId } from '../guards/utils/assert-token-type'
import { MAX_REQUEST_NESTING, createAuthValidationPipe } from '../pipes/auth-validation.pipe'
import { assertWorkspaceId } from './resolve-request-workspace'
import { resolveTenantId } from './resolve-tenant-id'
import { hasUnpairedSurrogate } from './unpaired-surrogate'

import type { ArgumentMetadata } from '@nestjs/common'

const HIGH = 'acme\uD800'
const LOW = 'acme\uDC00'
const REPLACEMENT = 'acme�'
const PAIR = 'acme😀'

class IdentifierDto {
  @IsString()
  tenantId!: string
}

class EmailDto {
  @IsEmail()
  email!: string
}

const BODY: ArgumentMetadata = { type: 'body', metatype: IdentifierDto }

/** The `{ field, message }` list a refusal carries. */
function detailsOf(error: unknown): unknown {
  return ((error as AuthException).getResponse() as { error: { details: unknown } }).error.details
}

describe('hasUnpairedSurrogate', () => {
  it.each([HIGH, LOW, '\uD800', '\uDC00', 'a\uDC00\uD800b'])('finds one in %j', (value) => {
    expect(hasUnpairedSurrogate(value)).toBe(true)
  })

  it.each([REPLACEMENT, PAIR, '', 'plain'])('finds none in %j', (value) => {
    expect(hasUnpairedSurrogate(value)).toBe(false)
  })
})

describe('the JWT claims that feed every user and tenant key', () => {
  it.each([HIGH, LOW])('refuses %j as a sub and as a tenantId with a 401', (value) => {
    expect(() => assertValidSub(value)).toThrow(AuthException)
    expect(() => assertValidTenantId(value)).toThrow(AuthException)
    try {
      assertValidSub(value)
    } catch (error) {
      expect((error as AuthException).getStatus()).toBe(401)
    }
  })

  it.each([REPLACEMENT, PAIR])('accepts %j', (value) => {
    expect(() => assertValidSub(value)).not.toThrow()
    expect(() => assertValidTenantId(value)).not.toThrow()
  })
})

describe('the tenant a request resolves to', () => {
  const req = {} as Request
  const field = [{ field: 'tenantId', message: 'tenantId must not contain an unpaired surrogate' }]

  it.each([HIGH, LOW])('refuses %j from the body', async (value) => {
    const refused = await resolveTenantId(value, req, undefined, null).catch(
      (error: unknown) => error
    )

    expect(detailsOf(refused)).toEqual(field)
    expect((refused as AuthException).getResponse()).toMatchObject({
      error: { code: AUTH_ERROR_CODES.VALIDATION }
    })
  })

  it.each([HIGH, LOW])('refuses %j from a resolver, which no DTO rule ever sees', async (value) => {
    const refused = await resolveTenantId(undefined, req, () => value, null).catch(
      (error: unknown) => error
    )

    expect(detailsOf(refused)).toEqual(field)
  })

  it('accepts the replacement character from either source', async () => {
    await expect(resolveTenantId(REPLACEMENT, req, undefined, null)).resolves.toBe(REPLACEMENT)
    await expect(resolveTenantId(undefined, req, () => REPLACEMENT, null)).resolves.toBe(
      REPLACEMENT
    )
  })
})

describe('the workspace a route or a message names', () => {
  it.each([HIGH, LOW])('refuses %j', (value) => {
    expect(() => assertWorkspaceId(value)).toThrow(AuthException)
  })

  it.each([REPLACEMENT, PAIR])('accepts %j', (value) => {
    expect(assertWorkspaceId(value)).toBe(value)
  })
})

describe('the request pipe every auth controller mounts', () => {
  const pipe = createAuthValidationPipe()

  it.each([HIGH, LOW])('refuses %j in a body, naming the field', async (value) => {
    const refused = await pipe.transform({ tenantId: value }, BODY).catch((error: unknown) => error)

    expect(detailsOf(refused)).toEqual([
      { field: 'tenantId', message: 'must not contain an unpaired surrogate' }
    ])
  })

  it.each([REPLACEMENT, PAIR])('accepts %j in a body', async (value) => {
    await expect(pipe.transform({ tenantId: value }, BODY)).resolves.toEqual({ tenantId: value })
  })

  it('refuses the address that makes isEmail throw, with a 400 in place of a URIError', async () => {
    const metadata: ArgumentMetadata = { type: 'body', metatype: EmailDto }

    for (const email of ['a@\uD800.example.com', '\uDC00@example.com', 'a@example.c\uD800m']) {
      const refused = await pipe.transform({ email }, metadata).catch((error: unknown) => error)

      expect(refused).toBeInstanceOf(AuthException)
      expect((refused as AuthException).getStatus()).toBe(400)
    }
  })

  it('refuses a route parameter and a query value, which carry no DTO of their own', async () => {
    const param: ArgumentMetadata = { type: 'param', data: 'workspaceId', metatype: String }
    const query: ArgumentMetadata = { type: 'query', metatype: IdentifierDto }

    expect(detailsOf(await pipe.transform(HIGH, param).catch((e: unknown) => e))).toEqual([
      { field: 'workspaceId', message: 'must not contain an unpaired surrogate' }
    ])
    expect(detailsOf(await pipe.transform({ tenantId: LOW }, query).catch((e) => e))).toEqual([
      { field: 'tenantId', message: 'must not contain an unpaired surrogate' }
    ])
  })

  it('finds a string inside an array and inside a nested object', async () => {
    const lenient = createAuthValidationPipe({ whitelist: false, forbidNonWhitelisted: false })
    const nested = { tenantId: 'ok', extra: { list: ['fine', { deep: HIGH }] } }

    const refused = await lenient.transform(nested, BODY).catch((error: unknown) => error)

    expect(detailsOf(refused)).toEqual([
      { field: 'extra.list.1.deep', message: 'must not contain an unpaired surrogate' }
    ])
  })

  it('refuses a property name that holds one, and never repeats the name', async () => {
    const lenient = createAuthValidationPipe({ whitelist: false, forbidNonWhitelisted: false })

    const refused = await lenient
      .transform({ tenantId: 'ok', ['k\uD800']: 1 }, BODY)
      .catch((error: unknown) => error)

    expect(detailsOf(refused)).toEqual([
      { field: 'body', message: 'a property name must not contain an unpaired surrogate' }
    ])
    expect(JSON.stringify(detailsOf(refused))).not.toContain('k')
  })

  it('does not repeat a nested name that cannot be shown', async () => {
    const lenient = createAuthValidationPipe({ whitelist: false, forbidNonWhitelisted: false })
    const refused = await lenient
      .transform({ tenantId: 'ok', ['bad\u0001name']: { inner: HIGH } }, BODY)
      .catch((error: unknown) => error)

    expect(detailsOf(refused)).toEqual([
      { field: 'body', message: 'must not contain an unpaired surrogate' }
    ])
  })

  it('answers a body nested ten thousand levels deep with a 400, not a stack overflow', async () => {
    let deep: unknown = 'leaf'
    for (let level = 0; level < 10_000; level += 1) deep = { next: deep }

    const refused = await pipe.transform(deep, BODY).catch((error: unknown) => error)

    expect(refused).toBeInstanceOf(AuthException)
    expect((refused as AuthException).getStatus()).toBe(400)
    expect(detailsOf(refused)).toEqual([
      {
        field: [...Array(MAX_REQUEST_NESTING - 1).fill('next'), 'next'].join('.'),
        message: `must not nest more than ${MAX_REQUEST_NESTING} levels deep`
      }
    ])
  })

  it('ends a cycle in the same way', async () => {
    const cyclic: Record<string, unknown> = { tenantId: 'ok' }
    cyclic['self'] = cyclic

    const refused = await pipe.transform(cyclic, BODY).catch((error: unknown) => error)

    expect((refused as AuthException).getStatus()).toBe(400)
  })

  it('accepts a body at exactly the nesting bound', async () => {
    const lenient = createAuthValidationPipe({ whitelist: false, forbidNonWhitelisted: false })
    let deep: unknown = 'leaf'
    for (let level = 0; level < MAX_REQUEST_NESTING - 1; level += 1) deep = { next: deep }

    await expect(lenient.transform({ tenantId: 'ok', deep }, BODY)).resolves.toBeDefined()
  })
})
