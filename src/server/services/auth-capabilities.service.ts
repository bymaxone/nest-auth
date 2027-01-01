/**
 * @fileoverview What this deployment offers, computed once at boot from the resolved options and
 * the controllers the module mounted.
 *
 * @layer Service
 */

import { Inject, Injectable } from '@nestjs/common'
import type { Response } from 'express'

import { AUTH_CODE_RESEND_COOLDOWN_SECONDS } from '../../shared/constants/code-delivery'
import type { AuthCapabilities } from '../../shared/types/capabilities.types'
import { BYMAX_AUTH_OPTIONS, BYMAX_AUTH_REGISTERED_CONTROLLERS } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { sha256 } from '../crypto/secure-token'
import { hasGoogleRedirectCredentials } from '../oauth/google/google-redirect-credentials'
import type { RegisteredControllers } from '../openapi/auth-openapi-fragment'

/** The block of {@link AuthCapabilities} that describes who may register. */
function describeRegistration(
  options: ResolvedOptions,
  mounted: RegisteredControllers
): AuthCapabilities['registration'] {
  return { enabled: mounted.auth, mode: mounted.auth ? options.registration : null }
}

/** The block of {@link AuthCapabilities} that describes the verification code of a new account. */
function describeEmailVerification(
  options: ResolvedOptions,
  mounted: RegisteredControllers
): AuthCapabilities['emailVerification'] {
  if (!mounted.auth) {
    return {
      enabled: false,
      required: null,
      otpLength: null,
      otpTtlSeconds: null,
      resendCooldownSeconds: null
    }
  }
  return {
    enabled: true,
    required: options.emailVerification.required,
    otpLength: 6,
    otpTtlSeconds: options.emailVerification.otpTtlSeconds,
    resendCooldownSeconds: AUTH_CODE_RESEND_COOLDOWN_SECONDS
  }
}

/** The block of {@link AuthCapabilities} that describes the workspace routes. */
function describeWorkspaces(
  options: ResolvedOptions,
  mounted: RegisteredControllers
): AuthCapabilities['workspaces'] {
  const workspaces = options.workspaces
  const enabled = mounted.workspaces && workspaces !== undefined
  if (!enabled) {
    return {
      enabled: false,
      invitations: false,
      roles: null,
      ownerRole: null,
      deletionGraceDays: null
    }
  }
  const owner = workspaces.roles.ownerRole
  const hierarchy = Object.keys(workspaces.roles.hierarchy)
  return {
    enabled: true,
    invitations: mounted.workspaceInvitations,
    roles: [owner, ...hierarchy.filter((role) => role !== owner)],
    ownerRole: owner,
    deletionGraceDays: workspaces.deletionGraceDays
  }
}

/** The block of {@link AuthCapabilities} that describes the password-reset flow. */
function describePasswordReset(
  options: ResolvedOptions,
  mounted: RegisteredControllers
): AuthCapabilities['passwordReset'] {
  const { method } = options.passwordReset
  return {
    enabled: mounted.passwordReset,
    method,
    otpLength: method === 'otp' ? options.passwordReset.otpLength : null,
    ttlSeconds:
      method === 'otp'
        ? options.passwordReset.otpTtlSeconds
        : options.passwordReset.tokenTtlSeconds,
    resendCooldownSeconds: AUTH_CODE_RESEND_COOLDOWN_SECONDS
  }
}

/** The social sign-in block of {@link AuthCapabilities}; the capability contributor reads it too. */
export function describeOAuth(
  options: ResolvedOptions,
  mounted: RegisteredControllers
): AuthCapabilities['oauth'] {
  const oauth = options.oauth
  const google = oauth?.google
  if (!mounted.oauth || oauth === undefined) return { redirectProviders: [], idTokenProviders: [] }
  const redirectable = hasGoogleRedirectCredentials(google)
  const idTokenProviders: ('google' | 'apple')[] = []
  if ((google?.idTokenAudiences?.length ?? 0) > 0) idTokenProviders.push('google')
  if ((oauth.apple?.audiences.length ?? 0) > 0) idTokenProviders.push('apple')
  return { redirectProviders: redirectable ? ['google'] : [], idTokenProviders }
}

/** Freezes a value and everything it holds, so a caller cannot change what the next one reads. */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const held of Object.values(value)) deepFreeze(held)
    Object.freeze(value)
  }
  return value
}

/** How long a shared cache may keep the answer, in seconds. */
const CAPABILITIES_MAX_AGE_SECONDS = 300

/**
 * Whether an `If-None-Match` header names the current entity tag.
 *
 * The comparison is the weak one RFC 9110 section 13.1.2 prescribes for a conditional `GET`: a
 * `W/` prefix is ignored, and `*` matches any current representation.
 *
 * @param header - The raw header value, when the request carried one.
 * @param etag - The quoted entity tag of the current value.
 */
function matchesEntityTag(header: string | undefined, etag: string): boolean {
  if (header === undefined) return false
  return header.split(',').some((candidate) => {
    const tag = candidate.trim().replace(/^W\//, '')
    return tag === '*' || tag === etag
  })
}

/**
 * Describes the server's configuration for a client that has to decide which screens to draw.
 *
 * The value is built field by field from named options, never by copying the options: a secret
 * added to the options reaches nothing here until someone names it. Every answer is the same
 * frozen object, so two calls return one reference.
 */
@Injectable()
export class AuthCapabilitiesService {
  private readonly capabilities: Readonly<AuthCapabilities>

  constructor(
    @Inject(BYMAX_AUTH_OPTIONS) options: ResolvedOptions,
    @Inject(BYMAX_AUTH_REGISTERED_CONTROLLERS) mounted: RegisteredControllers
  ) {
    const body = {
      schemaVersion: 1 as const,
      tokenDelivery: options.tokenDelivery,
      registration: describeRegistration(options, mounted),
      emailVerification: describeEmailVerification(options, mounted),
      password: { minLength: options.password.minLength, maxLength: 128 as const },
      passwordReset: describePasswordReset(options, mounted),
      // The change route lives on the password-reset controller, so one switch mounts both.
      passwordChange: { enabled: mounted.passwordReset },
      mfa: {
        enabled: mounted.mfa,
        recoveryCodeCount: mounted.mfa ? (options.mfa?.recoveryCodeCount ?? null) : null
      },
      sessions: { enabled: mounted.sessions },
      emailChange: { enabled: mounted.emailChange },
      accountDeletion: { enabled: mounted.accountDeletion },
      oauth: describeOAuth(options, mounted),
      invitations: { enabled: mounted.invitations },
      workspaces: describeWorkspaces(options, mounted),
      profile: { enabled: mounted.profile },
      // Not shipped yet: it reports off until the routes exist.
      preferences: { enabled: false },
      tenants: { registry: options.tenants.mode !== 'off' },
      routePrefix: options.routePrefix
    }
    // The digest covers the JSON of the fields above in the order they are written here.
    const { schemaVersion, ...fields } = body
    this.capabilities = deepFreeze({
      schemaVersion,
      etag: sha256(JSON.stringify(body)),
      ...fields
    })
  }

  /**
   * The server's capabilities.
   *
   * @returns The same frozen value on every call.
   */
  describeCapabilities(): AuthCapabilities {
    return this.capabilities
  }

  /**
   * Answers a `GET capabilities`: the value with its cache headers, or `304` with no body when the
   * caller already holds it.
   *
   * @param ifNoneMatch - The raw `If-None-Match` request header, when the request carried one.
   * @param res - The response; only its header setter and status are used.
   * @returns The capabilities, or nothing for a `304`.
   */
  respond(
    ifNoneMatch: string | undefined,
    res: Pick<Response, 'setHeader' | 'status'>
  ): AuthCapabilities | undefined {
    const etag = `"${this.capabilities.etag}"`
    res.setHeader('Cache-Control', `public, max-age=${CAPABILITIES_MAX_AGE_SECONDS}`)
    res.setHeader('ETag', etag)
    if (matchesEntityTag(ifNoneMatch, etag)) {
      res.status(304)
      return undefined
    }
    return this.capabilities
  }
}
