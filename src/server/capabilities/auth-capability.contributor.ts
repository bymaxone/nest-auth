/**
 * @fileoverview Tells `@bymax-one/nest-core` what this deployment of the package has switched on,
 * without importing it.
 * @layer server/capabilities
 */
import { Inject, Injectable, SetMetadata } from '@nestjs/common'

import { BYMAX_AUTH_OPTIONS, BYMAX_AUTH_REGISTERED_CONTROLLERS } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import type { RegisteredControllers } from '../openapi/auth-openapi-fragment'
import { describeOAuth } from '../services/auth-capabilities.service'
import { CAPABILITY_CONTRACT_VERSION, CAPABILITY_CONTRIBUTOR_METADATA } from './capability-contract'
import type { CapabilityContribution, CapabilityEntry } from './capability-contract'
import { BYMAX_AUTH_CAPABILITIES } from './capability-names'
import type { BymaxAuthCapabilityName } from './capability-names'

/** The version of this package, written into the server bundle by the build. */
declare const __BYMAX_AUTH_VERSION__: string

/** How one name is read: whether the deployment has it on, and whether the public document may say so. */
interface CapabilityRule {
  readonly isEnabled: (options: ResolvedOptions, mounted: RegisteredControllers) => boolean
  readonly isPublic: boolean
}

/**
 * One rule per name, so a name added to the list without a rule fails to compile. Every read comes
 * from the two sources the public capabilities route reads, which keeps the two answers equal.
 */
const RULES: Readonly<Record<BymaxAuthCapabilityName, CapabilityRule>> = {
  auth: { isEnabled: () => true, isPublic: false },
  'auth.registration': { isEnabled: (_o, m) => m.auth, isPublic: true },
  'auth.passwordReset': { isEnabled: (_o, m) => m.passwordReset, isPublic: true },
  'auth.oauth': {
    isEnabled: (o, m) => {
      const { redirectProviders, idTokenProviders } = describeOAuth(o, m)
      return redirectProviders.length + idTokenProviders.length > 0
    },
    isPublic: true
  },
  'auth.oauth.centralCallback': {
    isEnabled: (o, m) => m.oauth && o.oauth?.centralCallback?.enabled === true,
    isPublic: false
  },
  'auth.invitations': { isEnabled: (_o, m) => m.invitations, isPublic: true },
  'auth.emailChange': { isEnabled: (_o, m) => m.emailChange, isPublic: true },
  'auth.accountDeletion': { isEnabled: (_o, m) => m.accountDeletion, isPublic: true },
  'auth.profile': { isEnabled: (_o, m) => m.profile, isPublic: true },
  'auth.workspaces': {
    isEnabled: (o, m) => m.workspaces && o.workspaces !== undefined,
    isPublic: true
  },
  'auth.workspaces.invitations': {
    isEnabled: (o, m) => m.workspaces && o.workspaces !== undefined && m.workspaceInvitations,
    isPublic: true
  },
  'auth.mfa': { isEnabled: (_o, m) => m.mfa, isPublic: false },
  'auth.sessions': { isEnabled: (_o, m) => m.sessions, isPublic: false },
  'auth.platform': { isEnabled: (_o, m) => m.platform, isPublic: false },
  'auth.apiKeys': { isEnabled: (o) => o.apiKeys.enabled, isPublic: false },
  'auth.rateLimit': { isEnabled: (o) => o.rateLimit.enabled, isPublic: false },
  'auth.emailVerification': {
    isEnabled: (o, m) => m.auth && o.emailVerification.required,
    isPublic: false
  }
}

/** The rules in declaration order, which the tuple of names fixes. */
const ORDERED_RULES = Object.entries(RULES) as Array<[BymaxAuthCapabilityName, CapabilityRule]>

/**
 * The one capability contributor of this package. It carries names and flags only: never an option
 * value, a secret, a provider id or a route.
 */
@Injectable()
@SetMetadata(CAPABILITY_CONTRIBUTOR_METADATA, BYMAX_AUTH_CAPABILITIES)
export class AuthCapabilityContributor {
  /**
   * @param options - The resolved module options.
   * @param mounted - Which controllers this registration mounted.
   */
  constructor(
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions,
    @Inject(BYMAX_AUTH_REGISTERED_CONTROLLERS) private readonly mounted: RegisteredControllers
  ) {}

  /**
   * What this package reports. Synchronous, and it never throws: a name that cannot be read is
   * reported as disabled.
   *
   * @returns The contribution, one entry per name, in the order of the list.
   */
  contributeCapabilities(): CapabilityContribution {
    return {
      contractVersion: CAPABILITY_CONTRACT_VERSION,
      package: '@bymax-one/nest-auth',
      version: __BYMAX_AUTH_VERSION__,
      capabilities: ORDERED_RULES.map(([name, rule]): CapabilityEntry => this.entry(name, rule))
    }
  }

  /** One name's entry. The public flag is written only where it is true. */
  private entry(name: BymaxAuthCapabilityName, rule: CapabilityRule): CapabilityEntry {
    const isEnabled = this.read(rule)
    return rule.isPublic ? { name, isEnabled, isPublic: true } : { name, isEnabled }
  }

  /** Reads one rule, turning a failure into "off". */
  private read(rule: CapabilityRule): boolean {
    try {
      return rule.isEnabled(this.options, this.mounted)
    } catch {
      return false
    }
  }
}
