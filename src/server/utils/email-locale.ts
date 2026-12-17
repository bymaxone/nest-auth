/**
 * @fileoverview Reads an account's preferred language so every mail can carry it.
 *
 * @layer Utility
 */

import type { IUserRepository, TenantScopedUserRef } from '../interfaces/user-repository.interface'
import { pinned } from './settle'

/** The longest tag RFC 5646 §4.4.1 asks an implementation to accept. */
const MAX_TAG_LENGTH = 35

/** A language subtag, then at most six more subtags of one to eight letters or digits each. */
const WELL_FORMED_TAG = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8}){0,6}$/

/**
 * Whether every one-character subtag has a body: an extension singleton needs a subtag of two or
 * more characters after it, and `x` (private use) needs any subtag after it and closes the check.
 *
 * @param parts - The tag split on hyphens, already matched by the shape pattern.
 * @returns `false` for a tag such as `en-a` or `en-a-b` that RFC 5646 §2.1 does not allow.
 */
function singletonsHaveBody(parts: readonly string[]): boolean {
  // Stryker disable next-line EqualityOperator: at i === parts.length, at(i) is undefined, so the loop continues and ends; the bound is unobservable
  for (let i = 1; i < parts.length; i += 1) {
    if (parts.at(i)?.length !== 1) continue
    if (parts.at(i)?.toLowerCase() === 'x') return i < parts.length - 1
    if ((parts.at(i + 1)?.length ?? 0) < 2) return false
  }
  return true
}

/**
 * Whether `value` is a BCP 47 tag of a shape a mail provider can use.
 *
 * Only the shape is checked, not whether the language or region exists: the library never
 * interprets a language, and a registry of subtags is the provider's to hold.
 *
 * @param value - What the host's repository answered.
 * @returns `true` for a string of at most 35 characters in the tag's syntax.
 */
export function isWellFormedLocale(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_TAG_LENGTH &&
    WELL_FORMED_TAG.test(value) &&
    singletonsHaveBody(value.split('-'))
  )
}

/**
 * Reads the account's language, or answers nothing.
 *
 * A mail is never held back for a language, so a repository without `getLocale`, one that throws,
 * and one that answers anything but a well-formed tag all give the same answer: no locale. The
 * repository's error is not logged, since what a host's driver writes into a message is its own.
 *
 * @param repo - The user repository.
 * @param ref - The account.
 * @returns The tag, or `undefined`.
 */
export async function readLocale(
  repo: Pick<IUserRepository, 'getLocale'>,
  ref: TenantScopedUserRef
): Promise<string | undefined> {
  if (typeof repo.getLocale !== 'function') return undefined
  try {
    const locale = await pinned(repo.getLocale(ref))
    return isWellFormedLocale(locale) ? locale : undefined
  } catch {
    return undefined
  }
}

/**
 * Runs `send` with the account's language as its trailing argument, or with none.
 *
 * With no `getLocale` the send starts in the same tick, so a caller that relies on the provider
 * being called before its own response leaves keeps that. With one, the read comes first and the
 * send follows it. The locale is spread, never passed as `undefined`, so a provider sees exactly
 * the arguments it saw before the repository had a language to give.
 *
 * @param repo - The user repository.
 * @param ref - The account the mail is for.
 * @param send - Sends the mail; given the tag, or nothing.
 * @returns What `send` returns.
 */
export async function sendWithLocale<T>(
  repo: Pick<IUserRepository, 'getLocale'>,
  ref: TenantScopedUserRef,
  send: (...locale: [] | [string]) => Promise<T> | T
): Promise<T> {
  if (typeof repo.getLocale !== 'function') return await pinned(send())
  const locale = await pinned(readLocale(repo, ref))
  return await pinned(locale === undefined ? send() : send(locale))
}
