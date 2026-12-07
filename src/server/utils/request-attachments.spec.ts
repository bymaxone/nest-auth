/**
 * @fileoverview Where a later guard or decorator reads what a guard established, per context type.
 */

import type { ExecutionContext } from '@nestjs/common'

import { attachedApiKey, attachedUser, attachedWorkspace } from './request-attachments'

function contextOf(type: string, request: object): ExecutionContext {
  return {
    getType: <TContext>() => type as TContext,
    switchToHttp: () => ({ getRequest: () => request })
  } as ExecutionContext
}

const cases = [
  ['user', attachedUser],
  ['workspace', attachedWorkspace],
  ['apiKey', attachedApiKey]
] as const

describe.each(cases)('the attached %s', (property, attached) => {
  // The value shape is irrelevant here: only which source it is read from.
  const record = attached.remember as (request: object, value: object) => object
  const set = (request: object, value: object): object => record(request, value)

  // The server owns the request and the socket, so a value a host's own guard put there counts.
  it.each(['http', 'ws'])('is the property of the request under %s', (type) => {
    const written = { id: 'written' }

    expect(attached.of(contextOf(type, { [property]: written }))).toBe(written)
  })

  // Elsewhere that position holds what arrived with the call.
  it.each(['rpc', 'graphql', 'custom'])('ignores the property under %s', (type) => {
    expect(attached.of(contextOf(type, { [property]: { id: 'written' } }))).toBeUndefined()
  })

  // What a guard recorded wins over the property, and is handed back for the assignment.
  it.each(['rpc', 'graphql'])('is what a guard recorded under %s', (type) => {
    const request = { [property]: { id: 'written' } }
    const established = { id: 'established' }

    expect(set(request, established)).toBe(established)
    expect(attached.of(contextOf(type, request))).toBe(established)
  })

  // Nothing is ever reported over HTTP or WebSocket.
  it.each([
    ['http', { [property]: { id: 'written' } }, false],
    ['ws', { [property]: { id: 'written' } }, false],
    ['rpc', { [property]: { id: 'written' } }, true],
    ['graphql', { [property]: { id: 'written' } }, true],
    ['rpc', { [property]: null }, false],
    ['rpc', {}, false],
    ['graphql', undefined, true],
    ['graphql', null, true],
    ['rpc', 'text', false],
    ['rpc', 42, false],
    ['rpc', undefined, false],
    ['rpc', null, false],
    ['custom', 'text', true]
  ])('under %s with %j reports unconfirmed: %s', (type, request, expected) => {
    expect(attached.unconfirmed(contextOf(type, request as object))).toBe(expected)
  })

  // What a guard recorded, an anonymous caller included, is confirmed.
  it('is confirmed once a guard recorded it', () => {
    const request = { [property]: { id: 'written' } }
    set(request, { id: 'established' })

    expect(attached.unconfirmed(contextOf('rpc', request))).toBe(false)
  })

  // A record belongs to one request object.
  it('does not carry over to another request', () => {
    set({}, { id: 'established' })

    expect(attached.of(contextOf('rpc', {}))).toBeUndefined()
  })
})
