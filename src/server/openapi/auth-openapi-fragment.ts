/**
 * @fileoverview Derives this library's OpenAPI security posture from its resolved options.
 *
 * A pure function, separate from the contributor class that calls it, because everything
 * interesting here is a function of configuration and nothing of Nest: which schemes a
 * deployment can satisfy, which operations exist to describe, and what each of them requires.
 * The class is the adapter; this is the decision.
 *
 * **Why a library cannot state this statically.** The same build serves `/auth/login` in one
 * deployment and `/api/v2/identity/login` in another, with the credential in a cookie here and
 * in an `Authorization` header there, under cookie names the consumer chose. A static document
 * fragment would be wrong for every deployment but one. So the fragment is derived at the
 * consumer's boot, from the options that were actually resolved, and keyed by handler identity —
 * which survives every prefix, version and mount point.
 *
 * @layer OpenAPI
 */
import type { ResolvedOptions } from '../config/resolved-options'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'
import type { DerivedObjectSchema } from './derive-request-schemas'
import { REQUEST_SCHEMAS } from './generated/request-schemas'
import { OPERATION_ERRORS, errorResponses } from './operation-errors'
import { REQUEST_SCHEMAS_BY_CONTROLLER } from './request-schema-mounts'
import { SUCCESS_RESPONSES } from './success-responses'

/**
 * The contract revision this library writes fragments against.
 *
 * Inlined rather than imported, because this package depends on no other Bymax library — not
 * even in tests. A fragment carrying the wrong revision fails the consumer's document build
 * loudly and names this contributor, which is the failure mode the self-describing version
 * exists for; and the consumer's own suite is where the two constants can be compared at the
 * versions actually installed. See the conformance spec's gate.
 */
export const OPENAPI_CONTRACT_VERSION = 1

/**
 * The metadata key that marks a provider as a contributor.
 *
 * The documented string literal rather than nest-core's `BymaxOpenApiContributor()` decorator:
 * importing the decorator would make that package a dependency of this one. nest-core documents
 * the key as a literal precisely so a library can do this — it mints no random key per module
 * load. A typo here is silent (the provider is simply never discovered), which is why the
 * consumer's suite should assert it against `BYMAX_OPENAPI_CONTRIBUTOR_METADATA`.
 */
export const OPENAPI_CONTRIBUTOR_METADATA = 'bymax-one:openapi-contributor'

/**
 * The four security scheme names this library may define. A closed vocabulary.
 *
 * Each carries its transport, and that is load-bearing rather than decorative: a Security Scheme
 * Object has exactly one `type`, so `tokenDelivery: 'both'` cannot be one scheme — the
 * alternation lives in the requirement list, per OAS 3.0.3, which means the two transports need
 * two names. A bare `bymaxPlatformAccess` beside three suffixed names would then teach that the
 * suffix means "has a sibling", and a second platform transport would force either a breaking
 * rename or a permanent inconsistency.
 *
 * Renaming a scheme is a break a generated client feels, so these are stable identifiers. The
 * DEFINITIONS are derived from configuration; the names are not.
 */
export const AUTH_SECURITY_SCHEMES = {
  accessCookie: 'bymaxAuthAccessCookie',
  accessBearer: 'bymaxAuthAccessBearer',
  refreshCookie: 'bymaxAuthRefreshCookie',
  platformBearer: 'bymaxPlatformAccessBearer'
} as const

/**
 * The delivery setting, as `BymaxAuthModule.forRoot` accepts it.
 *
 * Aliased from the option rather than restated as a literal union, so a mode added there reaches
 * every derivation below it without anyone remembering to widen a second copy.
 */
export type TokenDeliverySetting = NonNullable<BymaxAuthModuleOptions['tokenDelivery']>

/**
 * Whether this delivery mode puts credentials in cookies.
 *
 * Shared with the consumer-facing derivation in `document-security`, deliberately. Both need the
 * same answer, and a second copy of `=== 'cookie' || === 'both'` is a place for the two to drift
 * — a drift that shows up as a document naming a scheme the deployment does not declare, which
 * fails a consumer's boot rather than their tests.
 *
 * @param tokenDelivery - The configured mode.
 * @returns `true` under `'cookie'` and `'both'`.
 */
export function deliversCookie(tokenDelivery: TokenDeliverySetting): boolean {
  return tokenDelivery === 'cookie' || tokenDelivery === 'both'
}

/**
 * Whether this delivery mode puts credentials in the Authorization header.
 *
 * @param tokenDelivery - The configured mode.
 * @returns `true` under `'bearer'` and `'both'`.
 */
export function deliversBearer(tokenDelivery: TokenDeliverySetting): boolean {
  return tokenDelivery === 'bearer' || tokenDelivery === 'both'
}

/** Which of this library's controllers a deployment actually mounted. */
export interface RegisteredControllers {
  auth: boolean
  passwordReset: boolean
  mfa: boolean
  sessions: boolean
  platform: boolean
  platformMfa: boolean
  invitations: boolean
  emailChange: boolean
  oauth: boolean
  workspaces: boolean
  workspaceInvitations: boolean
  workspaceAudit: boolean
  accountDeletion: boolean
  profile: boolean
  capabilities: boolean
}

/** One OpenAPI object, copied into the document and never interpreted. */
type FragmentObject = Readonly<Record<string, unknown>>

/** The shape `contributeOpenApi()` returns — structurally identical to nest-core's. */
export interface AuthOpenApiFragment {
  readonly contractVersion: typeof OPENAPI_CONTRACT_VERSION
  readonly operations: Readonly<Record<string, FragmentObject>>
  readonly components: {
    readonly securitySchemes: Readonly<Record<string, FragmentObject>>
    readonly schemas: Readonly<Record<string, DerivedObjectSchema>>
  }
}

/**
 * What a handler needs from the caller, before the deployment's transport is applied.
 *
 * `none` is not the absence of a requirement — it is the statement that the operation is
 * reachable unauthenticated, which OpenAPI writes as `security: []` and which a generated client
 * needs in order to NOT attach a credential. Leaving it out would let the document's own default
 * apply, and the consumer's default is "authenticated".
 */
export type Credential =
  | 'none'
  | 'access'
  /** The refresh credential is REQUIRED: with none of its forms present the operation 401s. */
  | 'refreshRequired'
  /**
   * BOTH credentials, and both required: the access token authorises the caller while the refresh
   * token names the session they are calling from. Without it the handler refuses.
   */
  | 'accessAndRefreshRequired'
  /**
   * The access token is required and the refresh token is READ: present, it identifies the
   * caller's own session; absent, the operation still succeeds with a lesser answer.
   */
  | 'accessWithOptionalRefresh'
  /**
   * The same, on an operation whose HTTP method carries no body — so the cookie is the only
   * channel the refresh token has, whatever `tokenDelivery` says.
   */
  | 'accessWithOptionalRefreshCookie'
  /**
   * Both credentials are READ and NEITHER is required. Each one it receives does more of the job,
   * and a caller with neither still gets an answer.
   *
   * **This reads like a gap in the generated document and is not one.** A reviewer sees an
   * operation that names two credentials and demands none, next to `me` and `wsTicket` which
   * demand one, and the natural reading is that a requirement went missing. It did not: `logout`
   * is the route a user whose fifteen-minute access token expired hours ago still has to reach,
   * so requiring that token would lock the session open on a device the user has already told the
   * system to sign out of. The credentials are named because each one does more of the job —
   * the refresh token revokes the session, the access token gets its `jti` blacklisted — and a
   * generated client attaches whichever it holds. A consumer's own reviewer reached exactly this
   * conclusion from the document alone, which is why the reasoning lives here rather than only in
   * the CHANGELOG entry that introduced it.
   *
   * **And the simplification it invites is a security bug, measured.** `@Public()` beside named
   * credentials is not a redundancy to tidy away: a consumer who read the decorator, concluded
   * `security: []` and dropped the alternatives shipped a document telling generated clients to
   * send nothing — and a logout that carries nothing answers `204` while revoking nothing, with
   * the same access token still getting `200` from `/me` afterwards. A user clicks sign out, sees
   * success, and stays signed in; no layer reports a failure. "Requires none" and "accepts and
   * acts on whichever arrives" are different statements, and this is the operation where
   * collapsing them costs a session rather than a rejected request.
   */
  | 'optionalAccessAndRefresh'
  | 'platform'
  | 'platformLogout'
  | 'platformRefresh'

/** The kinds whose requirement is built from BOTH credentials rather than from one. */
type TwoCredentialKind = Extract<
  Credential,
  | 'accessAndRefreshRequired'
  | 'accessWithOptionalRefresh'
  | 'accessWithOptionalRefreshCookie'
  | 'optionalAccessAndRefresh'
>

/**
 * Every operation this library can mount, with the credential it requires.
 *
 * Keyed by handler identity — `'<ControllerClassName>.<methodName>'` — which is what nest-core
 * resolves against the operations the scan produced. A key naming a handler the document does
 * not contain **fails the consumer's document build**, so the list is filtered by what the
 * deployment registered before it is contributed. That is why this is a table rather than a
 * literal: the fragment is a function of the module's own registration decisions.
 */
export const OPERATIONS: Readonly<
  Record<keyof RegisteredControllers, Readonly<Record<string, Credential>>>
> = {
  auth: {
    'AuthController.register': 'none',
    'AuthController.login': 'none',
    // Both read the refresh credential, and neither is behind a guard: they are `@Public()`
    // because an expired access token must not stop a caller from ending or renewing a
    // session. What authorises them is the refresh token itself.
    // Measured, and the two differ: `logout` answers 204 with no credential at all, while
    // `refresh` 401s. Describing them alike would tell a generated client that one demands
    // something it does not, or that the other tolerates something it will refuse.
    //
    // `logout` reads the ACCESS token too, and a document that omitted it caused a weaker
    // logout than the server performs: the handler blacklists that token's `jti` for whatever
    // life it has left, which is what ends a token carrying no `sid`, so a generated client
    // sending no `Authorization` header would leave such a token valid until it expires. Neither
    // credential is required — this is the operation a signed-out-by-expiry user reaches — so
    // every form is an alternative beside the empty one.
    'AuthController.logout': 'optionalAccessAndRefresh',
    'AuthController.refresh': 'refreshRequired',
    'AuthController.me': 'access',
    'AuthController.wsTicket': 'access',
    'AuthController.verifyEmail': 'none',
    'AuthController.resendVerification': 'none'
  },
  passwordReset: {
    'PasswordResetController.forgotPassword': 'none',
    'PasswordResetController.resetPassword': 'none',
    // Reads the refresh token to spare the caller's own session when it revokes the others, and
    // succeeds without it — a password change from a client that sent none simply signs every
    // session out, including the one that asked.
    'PasswordResetController.changePassword': 'accessWithOptionalRefresh',
    'PasswordResetController.verifyOtp': 'none',
    'PasswordResetController.resendOtp': 'none'
  },
  mfa: {
    'MfaController.setup': 'access',
    'MfaController.verifyEnable': 'access',
    // The challenge is reached with a temp token, not a session — by definition the caller has
    // no access token yet, which is what the challenge exists to earn.
    'MfaController.challenge': 'none',
    'MfaController.disable': 'access',
    'MfaController.regenerateRecoveryCodes': 'access'
  },
  sessions: {
    // Measured against the controller rather than inferred from the guard stack, and the three
    // differ. `listSessions` reads the refresh token to mark which session is the caller's own
    // and answers 200 without it. `revokeAllSessions` refuses
    // without it — it revokes everything EXCEPT the current session, so a request that cannot
    // name the current one would sign the caller out, and it answers `auth.session_not_found`
    // instead. `revokeSession` names its target in the path and reads no refresh token at all.
    'SessionController.listSessions': 'accessWithOptionalRefreshCookie',
    'SessionController.revokeAllSessions': 'accessAndRefreshRequired',
    'SessionController.revokeSession': 'access'
  },
  platform: {
    'PlatformAuthController.login': 'none',
    'PlatformAuthController.mfaChallenge': 'none',
    'PlatformAuthController.me': 'platform',
    // The access token authorises the logout; the refresh token in the body names the session
    // to end. Both are read, so both are described.
    'PlatformAuthController.logout': 'platformLogout',
    // Refresh is the one platform operation with no access token at all: the refresh token in
    // the body is the whole credential.
    'PlatformAuthController.refresh': 'platformRefresh',
    'PlatformAuthController.revokeSessions': 'platform'
  },
  platformMfa: {
    'PlatformMfaController.setup': 'platform',
    'PlatformMfaController.verifyEnable': 'platform',
    'PlatformMfaController.disable': 'platform',
    'PlatformMfaController.regenerateRecoveryCodes': 'platform'
  },
  invitations: {
    'InvitationController.invite': 'access',
    'InvitationController.revoke': 'access',
    // Accepting is how an invitee gets their first credential, so it cannot require one.
    'InvitationController.accept': 'none'
  },
  emailChange: {
    'EmailChangeController.requestChange': 'access',
    // Public because the holder is proving control of a mailbox, not of a session.
    'EmailChangeController.confirmChange': 'none',
    'EmailChangeController.cancelChange': 'access',
    'EmailChangeController.resendChange': 'access',
    'EmailChangePendingController.read': 'access'
  },
  accountDeletion: {
    'AccountDeletionController.deleteAccount': 'access'
  },
  profile: {
    'ProfileController.update': 'access'
  },
  capabilities: {
    'CapabilitiesController.describe': 'none'
  },
  oauth: {
    'OAuthController.initiate': 'none',
    'OAuthController.callback': 'none',
    // Issues the nonce of a sign-in that has no session yet; the provider and the optional tenant are the whole input.
    'OAuthController.nonce': 'none',
    // The provider's ID token in the body is the credential; the caller has no session yet.
    'OAuthController.token': 'none'
  },
  workspaces: {
    'WorkspaceController.list': 'access',
    'WorkspaceController.access': 'access',
    'WorkspaceController.switchTo': 'access',
    'WorkspaceController.members': 'access',
    'WorkspaceController.create': 'access',
    'WorkspaceController.rename': 'access',
    'WorkspaceController.scheduleDeletion': 'access',
    'WorkspaceController.restore': 'access',
    'WorkspaceController.changeRole': 'access',
    'WorkspaceController.removeMember': 'access',
    'WorkspaceController.leave': 'access',
    'WorkspaceController.transferOwnership': 'access'
  },
  workspaceInvitations: {
    'WorkspaceInvitationController.invite': 'access',
    'WorkspaceInvitationController.list': 'access',
    'WorkspaceInvitationController.resend': 'access',
    'WorkspaceInvitationController.revoke': 'access',
    // Public: the holder has a token, not a session. Every token that cannot be previewed gets the same answer.
    'WorkspaceInvitationController.preview': 'none',
    'WorkspaceInvitationController.accept': 'access',
    // Public: the holder proves the mailbox with the token and chooses a password.
    'WorkspaceInvitationController.acceptSignup': 'none'
  },
  workspaceAudit: {
    'WorkspaceAuditController.list': 'access'
  }
}

/**
 * Prose a handler needs in the rendered document, keyed the same way the table is.
 *
 * A `Map` rather than an object literal so the lookup is a method call: indexing a record by a
 * variable is an object-injection sink the security lint flags, and this repository's precedent
 * is to reach for `Map` there rather than to accept a warning.
 *
 * Contributed as a `description` because nest-core merges a fragment member only where the scan
 * produced none (`{...members, ...operation}`), so a consumer who wrote their own `@ApiOperation`
 * keeps it and one who wrote nothing gets this. Nothing here restates what `security` already
 * says — a description that paraphrases the requirement is noise. These are the facts a
 * requirement CANNOT carry.
 */
const OPERATION_DESCRIPTIONS = new Map<string, string>([
  [
    // Measured by a consumer against a running deployment, and the reason this entry exists: a
    // logout called with no credential answers `204` and revokes NOTHING — the same access token
    // still gets `200` from `/me` afterwards. Every other imprecision in this fragment costs a
    // caller one rejected request; this one hands them a success while they stay signed in.
    //
    // The operation requires nothing, deliberately, so `security` cannot express any of that: an
    // empty requirement and an optional one render identically to a reader who is skimming. The
    // sentence is therefore the only place a person building a sign-out learns that the credential
    // they omitted was the one doing the work.
    'AuthController.logout',
    'Revokes the session and blacklists the access token, using whichever credentials the ' +
      'request carries. NEITHER is required — an operator whose access token has expired must ' +
      'still be able to sign out — but a call that carries none succeeds without revoking ' +
      'anything. Under `tokenDelivery: bearer` the refresh token in the request body is the only ' +
      'channel there is, so omitting it makes this a silent no-op.'
  ],
  // The two lists are the routes a reader would suspect of enumerating, and the requirement
  // cannot say that they do not: both answer only data the caller already belongs to.
  [
    'WorkspaceController.list',
    "Lists only the caller's own active memberships. The tenant and the member come from the " +
      'access token, and the cursor says where the next page starts, never whose memberships ' +
      'are listed.'
  ],
  [
    'WorkspaceController.scheduleDeletion',
    "Schedules the workspace for deletion and ends every member's access at once. The caller is " +
      're-proved: by the account password in the request body, or, for an account with no ' +
      'password, by a recent sign-in. It is a POST because a body on DELETE has no defined semantics.'
  ],
  [
    'WorkspaceController.transferOwnership',
    'Hands ownership to another active member. Only an owner may do it. The caller is re-proved: by ' +
      'the account password in the request body, or, for an account with no password, by a recent ' +
      'sign-in. The caller is checked as the owner before the password is looked at.'
  ],
  [
    'WorkspaceInvitationController.invite',
    'Invites an address to the workspace, or resends to one already invited. The answer is 204 ' +
      'whether or not the address has an account. An address that already belongs to the ' +
      'workspace is refused with 409, and a non-owner may invite only to a role strictly below ' +
      'their own.'
  ],
  [
    'WorkspaceInvitationController.preview',
    'Tells a token holder what the token is for, without signing in. A token that never ' +
      'existed, expired, was used, or names a workspace that is gone is answered with the same ' +
      'error.'
  ],
  [
    'WorkspaceController.members',
    'Lists the members of the workspace named in the path, to a caller the workspace guard ' +
      'admitted to it with a role the deployment allows to view members. The cursor says where ' +
      'the next page starts, never which workspace is listed.'
  ]
])

/**
 * The request body the two dashboard token operations read when the refresh token is not a
 * cookie.
 *
 * Contributed rather than declared on a DTO because there is no DTO: both handlers read the raw
 * body through `TokenDeliveryService`, so `@nestjs/swagger` has nothing to scan and a generated
 * client is told to POST nothing. Optional, because under `'both'` the same operation accepts
 * the cookie instead.
 */
const REFRESH_BODY: FragmentObject = {
  required: false,
  content: {
    'application/json': {
      schema: {
        type: 'object',
        properties: {
          refreshToken: {
            type: 'string',
            // The bound `RefreshTokenBodyDto` publishes in the request-schema artifact; a spec
            // holds the two equal.
            minLength: 1,
            maxLength: 2048,
            description: 'The refresh token, when it is not delivered as a cookie.'
          }
        }
      }
    }
  }
}

/**
 * The same body under `'bearer'`, where it is the only channel there is.
 *
 * Both requirements are needed and they are not the same statement: `required: true` says a body
 * must be sent, and the schema's `required` says what must be in it. With only the first, a
 * generated client would accept `{}` as a valid refresh request — a call the service answers by
 * handing `TokenDeliveryService` an empty string, which cannot succeed. Under `'both'` the
 * property requirement would be wrong instead: the cookie may carry the token, so a body that
 * omits it is a request the deployment really does accept.
 *
 * Written out rather than spread from {@link REFRESH_BODY}, and the duplication is the cheaper
 * mistake: `{...REFRESH_BODY, required: true}` is what this was, and it reads as complete while
 * reaching only the outer field — the schema underneath kept saying the property was optional.
 * A contract three deployments read literally is safer as three literals, each pinned whole by a
 * test, than as one literal and two derivations that look right.
 */
const REQUIRED_REFRESH_BODY: FragmentObject = {
  required: true,
  content: {
    'application/json': {
      schema: {
        type: 'object',
        required: ['refreshToken'],
        properties: {
          refreshToken: {
            type: 'string',
            minLength: 1,
            maxLength: 2048,
            description: 'The refresh token, when it is not delivered as a cookie.'
          }
        }
      }
    }
  }
}

/** The same body, required — the platform surface never accepts a cookie. */
const PLATFORM_REFRESH_BODY: FragmentObject = {
  required: true,
  content: {
    'application/json': {
      schema: {
        type: 'object',
        required: ['refreshToken'],
        properties: {
          refreshToken: {
            type: 'string',
            minLength: 1,
            maxLength: 2048,
            description: 'The platform refresh token.'
          }
        }
      }
    }
  }
}

/**
 * The request schemas of the controllers a deployment mounted.
 *
 * A DTO that more than one family takes is contributed once, under its class name, because the
 * result is keyed by name.
 *
 * @param registered - Which of this library's controllers the deployment mounted.
 * @returns The schemas, keyed by DTO class name.
 */
function schemasFor(
  registered: RegisteredControllers
): Readonly<Record<string, DerivedObjectSchema>> {
  const schemas: Record<string, DerivedObjectSchema> = {}
  for (const [controller, names] of Object.entries(REQUEST_SCHEMAS_BY_CONTROLLER)) {
    if (!registered[controller as keyof RegisteredControllers]) continue
    for (const name of names) {
      const schema = REQUEST_SCHEMAS[name]
      if (schema === undefined) throw new Error(`no generated request schema for ${name}`)
      schemas[name] = schema
    }
  }
  return schemas
}

/**
 * Builds this library's fragment for one resolved deployment.
 *
 * @param options - The options this deployment resolved.
 * @param registered - Which of this library's controllers it mounted.
 * @returns The fragment to hand to nest-core.
 */
export function buildAuthOpenApiFragment(
  options: ResolvedOptions,
  registered: RegisteredControllers
): AuthOpenApiFragment {
  const cookieDelivery = deliversCookie(options.tokenDelivery)
  const bearerDelivery = deliversBearer(options.tokenDelivery)

  const operations: Record<string, FragmentObject> = {}

  for (const [controller, handlers] of Object.entries(OPERATIONS)) {
    if (!registered[controller as keyof RegisteredControllers]) continue

    const errors = OPERATION_ERRORS[controller as keyof RegisteredControllers]
    for (const [handler, credential] of Object.entries(handlers)) {
      const described = describe(credential, cookieDelivery, bearerDelivery)
      const note = OPERATION_DESCRIPTIONS.get(handler)
      // A handler with no row would describe no errors at all; refusing names it at boot instead.
      const sources = errors[handler]
      if (sources === undefined) throw new Error(`no OPERATION_ERRORS row for ${handler}`)
      operations[handler] = {
        ...(note === undefined ? described : { ...described, description: note }),
        responses: {
          ...SUCCESS_RESPONSES.get(handler),
          ...errorResponses(sources, options.rateLimit.enabled, options.openapi.errorBodies)
        }
      }
    }
  }

  return {
    contractVersion: OPENAPI_CONTRACT_VERSION,
    operations,
    components: {
      securitySchemes: schemesFor(options, registered, cookieDelivery, bearerDelivery),
      schemas: schemasFor(registered)
    }
  }
}

/**
 * The security requirement — and, where one is read, the request body — for one credential.
 *
 * The alternation under `'both'` is a two-entry requirement LIST, which OpenAPI reads as OR: a
 * caller satisfies the operation with either the cookie or the bearer token. Writing it as one
 * entry with two schemes would mean AND, and would describe a server that demands the credential
 * twice.
 */
function describe(
  credential: Credential,
  cookieDelivery: boolean,
  bearerDelivery: boolean
): FragmentObject {
  switch (credential) {
    case 'none':
      return { security: [] }
    case 'access':
      return {
        security: [
          ...(cookieDelivery ? [{ [AUTH_SECURITY_SCHEMES.accessCookie]: [] }] : []),
          ...(bearerDelivery ? [{ [AUTH_SECURITY_SCHEMES.accessBearer]: [] }] : [])
        ]
      }
    case 'refreshRequired':
      // Under `'bearer'` there is no refresh scheme to reference — the token arrives in the body,
      // which OpenAPI models as a request body and not as a security scheme. So a scheme the
      // resolved options cannot satisfy is ABSENT rather than defined-and-unreferenced, and the
      // body carries the requirement instead: REQUIRED here, because with neither form present
      // this operation refuses.
      //
      // Under `'both'` either form works, and the empty requirement is what says so: a two-entry
      // list `[{cookie}, {}]` reads as "the cookie, OR nothing declared here" — which is how
      // OpenAPI expresses a credential that may arrive somewhere it cannot model. Without the
      // empty entry the document would refuse to describe the body-only caller, who is valid.
      return {
        security: cookieDelivery
          ? bearerDelivery
            ? [{ [AUTH_SECURITY_SCHEMES.refreshCookie]: [] }, {}]
            : [{ [AUTH_SECURITY_SCHEMES.refreshCookie]: [] }]
          : [],
        ...(bearerDelivery
          ? { requestBody: cookieDelivery ? REFRESH_BODY : REQUIRED_REFRESH_BODY }
          : {})
      }
    case 'accessAndRefreshRequired':
    case 'accessWithOptionalRefresh':
    case 'accessWithOptionalRefreshCookie':
    case 'optionalAccessAndRefresh':
      return describeTwoCredentials(credential, cookieDelivery, bearerDelivery)
    case 'platform':
      return { security: [{ [AUTH_SECURITY_SCHEMES.platformBearer]: [] }] }
    case 'platformLogout':
      // `@Public()`, deliberately: an operator whose access token expired must still be able to
      // end the session, so the refresh token alone is enough. Both are read and NEITHER is
      // required — the empty alternative beside the bearer scheme is what lets a generated
      // client model the refresh-only logout the server supports.
      return {
        security: [{ [AUTH_SECURITY_SCHEMES.platformBearer]: [] }, {}],
        requestBody: { ...PLATFORM_REFRESH_BODY, required: false }
      }
    case 'platformRefresh':
      return { security: [], requestBody: PLATFORM_REFRESH_BODY }
  }
}

/**
 * The requirement for an operation that reads BOTH the access and the refresh credential.
 *
 * OpenAPI writes AND as ONE requirement entry carrying both schemes — the opposite of the
 * alternation elsewhere in this file, where each entry is a separate alternative. So the list is
 * the product of the two channels: every access form, once with the refresh cookie beside it and
 * once without, the second being the body-borne refresh token that `security` cannot name.
 *
 * A half that is not required earns its own alternatives — the access form alone, the refresh
 * cookie alone, and where NEITHER is required the empty entry that says a caller with nothing at
 * all still gets an answer. Ordering matters to a generated client: a generator attaches the
 * credentials of the first requirement it can satisfy, so the entry naming both comes first and
 * the leanest one last, and a client holding both sends both.
 *
 * Under `'both'` a required refresh half and an optional one produce the same document, and that
 * is a property of the format rather than a shortcut: once a body-borne alternative exists, no
 * requirement list can insist on a credential that might be arriving in the body. The two still
 * differ under `'cookie'`, where the requirement is expressible, and under `'bearer'`, where the
 * body carries it.
 *
 * @param credential - Which two-credential kind this operation is.
 * @param cookieDelivery - Whether this deployment delivers credentials as cookies.
 * @param bearerDelivery - Whether this deployment delivers them in headers and bodies.
 * @returns The security requirement, plus the request body where one channel is the body.
 */
function describeTwoCredentials(
  credential: TwoCredentialKind,
  cookieDelivery: boolean,
  bearerDelivery: boolean
): FragmentObject {
  const required = {
    access: credential !== 'optionalAccessAndRefresh',
    refresh: credential === 'accessAndRefreshRequired'
  }

  // A body is a channel only where the deployment delivers credentials that way AND the
  // operation's HTTP method defines what a payload means. OpenAPI 3.0.3 defers to RFC 7231 here:
  // on GET and DELETE a `requestBody` **SHALL be ignored by consumers**, so contributing one
  // describes a request no generated client sends. The cookie remains, because a cookie rides on
  // the request line rather than in a payload.
  const bodyChannel = bearerDelivery && credential !== 'accessWithOptionalRefreshCookie'

  const accessSchemes = [
    ...(cookieDelivery ? [AUTH_SECURITY_SCHEMES.accessCookie] : []),
    ...(bearerDelivery ? [AUTH_SECURITY_SCHEMES.accessBearer] : [])
  ]

  // Each access form with the refresh cookie required beside it — only where cookies deliver it,
  // since elsewhere there is no such scheme to name.
  const withRefreshCookie = cookieDelivery
    ? accessSchemes.map((access) => ({
        [access]: [],
        [AUTH_SECURITY_SCHEMES.refreshCookie]: []
      }))
    : []

  // Each access form alone. Under a mode with a body this is the body-borne refresh token — the
  // same "or a credential this member cannot model" the empty entry states elsewhere; on a
  // cookie-only deployment it appears only when the operation tolerates no refresh token at all.
  const accessAlone =
    bearerDelivery || !required.refresh ? accessSchemes.map((access) => ({ [access]: [] })) : []

  // The refresh cookie without any access token, and then nothing at all. Both exist only where
  // the access half is optional too — which is `logout`, the operation a user whose access token
  // expired hours ago still has to be able to reach.
  const refreshAlone =
    !required.access && cookieDelivery ? [{ [AUTH_SECURITY_SCHEMES.refreshCookie]: [] }] : []
  const nothing = !required.access && !required.refresh ? [{}] : []

  return {
    security: [...withRefreshCookie, ...accessAlone, ...refreshAlone, ...nothing],
    ...(bodyChannel
      ? { requestBody: cookieDelivery || !required.refresh ? REFRESH_BODY : REQUIRED_REFRESH_BODY }
      : {})
  }
}

/** The controller families whose operations reference a dashboard credential. */
const DASHBOARD_FAMILIES = [
  'auth',
  'passwordReset',
  'mfa',
  'sessions',
  'invitations',
  'emailChange',
  'accountDeletion',
  'profile'
] as const satisfies readonly (keyof RegisteredControllers)[]

/**
 * The scheme definitions a deployment can actually satisfy.
 *
 * A scheme the resolved options cannot satisfy is neither defined nor referenced — absent, not
 * unreferenced. Two reasons, and the second is the one that decides it: nest-core fails the boot
 * on a requirement naming a scheme the document does not define, so definition and reference
 * have to agree; and a document that defines `bymaxAuthAccessBearer` on a cookie-only deployment
 * tells a client generator to offer a credential the server will not read.
 *
 * The cookie NAMES are the consumer's to choose, which is the other half of why this cannot be
 * static: `apiKey`-in-cookie schemes carry the name, and a document naming `access_token` on a
 * deployment that renamed it describes a different server.
 */
function schemesFor(
  options: ResolvedOptions,
  registered: RegisteredControllers,
  cookieDelivery: boolean,
  bearerDelivery: boolean
): Record<string, FragmentObject> {
  const schemes: Record<string, FragmentObject> = {}

  // The dashboard schemes exist only where a dashboard operation does, so ANY deployment without
  // one defines neither — platform-only and oauth-only alike. `oauth` is deliberately absent
  // from `DASHBOARD_FAMILIES`: its operations are public and reference no credential, so
  // mounting it alone contributes operations and zero schemes. Naming only the platform case
  // here reads as if it were the sole one, which is how it reached the README as a narrower
  // rule than it is.
  const dashboardMounted = DASHBOARD_FAMILIES.some((family) => registered[family])

  if (dashboardMounted && cookieDelivery) {
    schemes[AUTH_SECURITY_SCHEMES.accessCookie] = {
      type: 'apiKey',
      in: 'cookie',
      name: options.cookies.accessTokenName,
      description: 'Access token, delivered as an HttpOnly cookie.'
    }
  }

  if (dashboardMounted && bearerDelivery) {
    schemes[AUTH_SECURITY_SCHEMES.accessBearer] = {
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
      description: 'Access token, delivered in the Authorization header.'
    }
  }

  // Three controllers reference the refresh cookie, so any of them mounted defines it: `auth`
  // for `logout` and `refresh`, `sessions` for the two handlers that identify the caller's own
  // session by it, and `passwordReset` for the change that spares that session while ending the
  // rest. Defining it from `auth` alone left a deployment mounting only the session surface
  // referencing a scheme its document never declared — which fails a consumer's document build,
  // the failure this whole absent-not-unreferenced rule exists to prevent.
  if ((registered.auth || registered.sessions || registered.passwordReset) && cookieDelivery) {
    schemes[AUTH_SECURITY_SCHEMES.refreshCookie] = {
      type: 'apiKey',
      in: 'cookie',
      name: options.cookies.refreshTokenName,
      description: 'Refresh token, delivered as an HttpOnly cookie scoped to the auth prefix.'
    }
  }

  // The platform credential is bearer in every mode: `extractPlatformAccessToken` reads the
  // Authorization header whatever `tokenDelivery` says, so a cookie-only deployment still
  // authenticates its platform admins by header. The pair never has a refresh scheme, in any
  // mode — the platform refresh token is a body field.
  if (registered.platform || registered.platformMfa) {
    schemes[AUTH_SECURITY_SCHEMES.platformBearer] = {
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
      description:
        'Platform administrator access token, always delivered in the Authorization header ' +
        'regardless of tokenDelivery.'
    }
  }

  return schemes
}
