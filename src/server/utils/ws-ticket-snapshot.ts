/**
 * @fileoverview The shape check of a WebSocket ticket read back from the store.
 *
 * @layer Utils
 */

import type { WsTicketPlane, WsTicketSnapshot } from '../interfaces/ws-ticket.interface'

/** Whether a value is a non-negative whole number of seconds. */
function isWholeSeconds(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/**
 * Whether an unknown value is a well-formed {@link WsTicketSnapshot}.
 *
 * The record is read back from Redis, which the sibling implementation also writes, so it is
 * parsed defensively rather than cast: a snapshot missing `mfaVerified` would otherwise
 * authorize a socket as MFA-satisfied through an `undefined` that reads as false only by luck
 * of the comparison used downstream.
 *
 * @param value - The parsed JSON read back from the store.
 * @returns `true` when every required field is present and correctly typed.
 */
export function isWsTicketSnapshot(value: unknown): value is WsTicketSnapshot {
  // No separate shape guard: a scalar reads every field as `undefined` and fails the first `typeof`,
  // and `null` reads as an empty record, so each is refused by the field checks below.
  const record = (value ?? {}) as Record<string, unknown>
  return (
    typeof record['sub'] === 'string' &&
    typeof record['role'] === 'string' &&
    typeof record['status'] === 'string' &&
    typeof record['mfaEnabled'] === 'boolean' &&
    typeof record['mfaVerified'] === 'boolean' &&
    typeof record['jti'] === 'string' &&
    record['jti'] !== '' &&
    typeof record['epoch'] === 'number' &&
    Number.isSafeInteger(record['epoch']) &&
    record['epoch'] >= 0 &&
    (record['exp'] === undefined || isWholeSeconds(record['exp'])) &&
    (record['tenantId'] === undefined || typeof record['tenantId'] === 'string') &&
    (record['plane'] === undefined ||
      record['plane'] === 'dashboard' ||
      record['plane'] === 'platform')
  )
}

/**
 * The plane a redeemed snapshot belongs to, or `undefined` when it cannot be told.
 *
 * A written `plane` must agree with the tenant: `dashboard` names a non-empty tenant and `platform`
 * names none, so a record that contradicts itself has no plane. A record with no `plane` (written by
 * another backend) is a dashboard one when it names a non-empty tenant and has no plane when it names
 * none, because "no tenant" alone does not say it was a platform ticket.
 *
 * @param snapshot - A snapshot that passed {@link isWsTicketSnapshot}.
 * @returns The plane, or `undefined` for a snapshot that must be refused.
 */
export function wsTicketPlane(snapshot: WsTicketSnapshot): WsTicketPlane | undefined {
  const named = snapshot.tenantId !== undefined && snapshot.tenantId !== ''
  if (snapshot.plane === 'platform') return snapshot.tenantId === undefined ? 'platform' : undefined
  return named ? 'dashboard' : undefined
}
