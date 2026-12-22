/**
 * @fileoverview Appends one authentication event to the host's event port.
 *
 * Every authentication path calls {@link AuthEventsRecorder.record} once, where the action
 * completes. With `events.mode: 'best-effort'` the append is detached: a store that is slow,
 * throws or never answers cannot delay or fail the action. With `'required'` the append is awaited
 * and a failure, or a store that does not answer within `events.timeoutMs`, ends the action in
 * `auth.service_unavailable`.
 *
 * @layer Service
 */

import { Inject, Injectable, Logger, Optional } from '@nestjs/common'

import { BYMAX_AUTH_OPTIONS, GUARDED_AUTH_EVENT_REPOSITORY } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import {
  AUTH_EVENT_USER_AGENT_MAX,
  AUTH_EVENT_VOCABULARY,
  type AuthEventType,
  type AuthEventVia
} from '../constants/auth-events'
import { randomUUID } from '../crypto/captured-crypto'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type {
  AuthEventPlane,
  AuthEventRecord,
  IAuthEventRepository
} from '../interfaces/auth-event-repository.interface'
import { logEventAppend } from '../observability/log-event'
import { isIP } from '../utils/captured-builtins'
import { UNKNOWN_ADDRESS, maskAddress } from '../utils/mask-address'
import { PinnedAll, detached, pinned, withDeadline } from '../utils/settle'

/** What a call site knows about an event; the recorder adds the identifier and the instant. */
export interface AuthEventInput {
  type: AuthEventType
  plane: AuthEventPlane
  /** The empty string on the platform plane. */
  tenantId: string
  userId?: string | null
  /** The address as login normalizes it. */
  email?: string | null
  /** A reason of the closed vocabulary of the type. */
  reason?: string | null
  ip: string
  userAgent: string
  sessionFamily?: string | null
  via?: AuthEventVia | null
}

/** Whether `value` is one address; a zone index is refused because `isIP` accepts one of any length. */
function isAddress(value: string): boolean {
  return !value.includes('%') && isIP(value) !== 0
}

/** Removes control characters, line and paragraph separators, then cuts to the stored length. */
function cleanUserAgent(value: string): string {
  let out = ''
  for (const char of value) {
    if (out.length + char.length > AUTH_EVENT_USER_AGENT_MAX) break
    const code = char.charCodeAt(0)
    const control = code <= 0x1f || (code >= 0x7f && code <= 0x9f)
    if (!control && code !== 0x2028 && code !== 0x2029) out += char
  }
  return out
}

/**
 * Records authentication events through the guarded event repository.
 *
 * Does nothing unless `events.enabled` is true and the host provided the port; the module refuses
 * to start when only one of the two is set.
 */
@PinnedAll()
@Injectable()
export class AuthEventsRecorder {
  private readonly logger = new Logger(AuthEventsRecorder.name)
  private readonly types: ReadonlySet<AuthEventType>

  constructor(
    @Optional()
    @Inject(GUARDED_AUTH_EVENT_REPOSITORY)
    private readonly repository: IAuthEventRepository | undefined,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions
  ) {
    this.types = new Set(options.events.types)
  }

  /** Whether an event of `type` would be stored. */
  wants(type: AuthEventType): boolean {
    return this.options.events.enabled && this.repository !== undefined && this.types.has(type)
  }

  /**
   * Records one event.
   *
   * @param input - What the call site knows.
   * @returns Resolves at once in `'best-effort'` mode; in `'required'` mode, after the store
   *   accepted the event.
   * @throws {AuthException} `auth.service_unavailable` in `'required'` mode when the store fails.
   */
  async record(input: AuthEventInput): Promise<void> {
    const repository = this.repository
    if (repository === undefined || !this.wants(input.type)) return
    const store = (): Promise<void> => repository.append(this.build(input))
    if (this.options.events.mode === 'required') {
      try {
        const { timeoutMs } = this.options.events
        const answer = await pinned(
          withDeadline(store, timeoutMs, 'the event store did not answer')
        )
        answer.value
      } catch (error: unknown) {
        logEventAppend(this.logger, input.type)
        throw new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE, undefined, { cause: error })
      }
      return
    }
    detached(store, () => {
      logEventAppend(this.logger, input.type)
    })
  }

  /**
   * Records one event without waiting for the store and without letting it change the caller's
   * outcome: a failure is logged with the type only, never raised.
   *
   * @param input - What the call site knows.
   */
  emit(input: AuthEventInput): void {
    detached(
      () => this.record(input),
      () => {
        logEventAppend(this.logger, input.type)
      }
    )
  }

  /**
   * Records one event the way `events.mode` asks: detached in best-effort, awaited in required.
   * A caller awaits the result at the point where a refused append must stop the action.
   *
   * @param input - What the call site knows.
   * @throws AuthException `auth.service_unavailable` in required mode when the store refuses.
   */
  async settle(input: AuthEventInput): Promise<void> {
    if (this.options.events.mode === 'required') await pinned(this.record(input))
    else this.emit(input)
  }

  /** Builds the stored record, applying `storeEmail`, `storeIp` and the reason vocabulary. */
  private build(input: AuthEventInput): AuthEventRecord {
    const { storeEmail, storeIp } = this.options.events
    const address = isAddress(input.ip) ? input.ip : UNKNOWN_ADDRESS
    const reasons: readonly string[] = AUTH_EVENT_VOCABULARY[input.type]
    const reason = input.reason ?? null
    return {
      id: randomUUID(),
      at: new Date(Date.now()).toISOString(),
      type: input.type,
      plane: input.plane,
      tenantId: input.tenantId,
      userId: input.userId ?? null,
      email: storeEmail === 'none' ? null : (input.email ?? null),
      reason: reason !== null && reasons.includes(reason) ? reason : null,
      ip: storeIp === 'masked' ? maskAddress(address) : address,
      userAgent: cleanUserAgent(input.userAgent),
      sessionFamily: input.sessionFamily ?? null,
      via: input.via ?? null
    }
  }
}
