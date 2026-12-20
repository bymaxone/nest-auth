/**
 * Unit tests for {@link DeleteAccountDto}.
 *
 * Pure DTO validation: the password is optional, and when present it is a bounded string.
 *
 * @layer DTO
 */

import 'reflect-metadata'

import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'

import { DeleteAccountDto, WorkspaceResolutionDto } from './delete-account.dto'

function buildDto(password?: unknown): DeleteAccountDto {
  const dto = new DeleteAccountDto()
  if (password !== undefined) Object.assign(dto, { password })
  return dto
}

describe('DeleteAccountDto', () => {
  // An account with no password proves itself by a recent sign-in and has nothing to send.
  it('accepts a body without a password', async () => {
    expect(await validate(buildDto())).toHaveLength(0)
  })

  it.each([
    ['a one-character password', 'a'],
    ['a 128-character password', 'a'.repeat(128)]
  ])('accepts %s', async (_label, password) => {
    expect(await validate(buildDto(password))).toHaveLength(0)
  })

  // Bounded at both ends: empty proves nothing, and an unbounded one is a cheap way to make
  // someone else pay for a key derivation.
  it.each([
    ['an empty password', ''],
    ['a password over 128 characters', 'a'.repeat(129)],
    ['a non-string password', 42]
  ])('refuses %s', async (_label, password) => {
    const errors = await validate(buildDto(password))

    expect(errors.map((e) => e.property)).toEqual(['password'])
  })
})

describe('DeleteAccountDto workspaces', () => {
  function bodyOf(workspaces: unknown): DeleteAccountDto {
    return plainToInstance(DeleteAccountDto, { workspaces })
  }

  it('accepts a transfer and a delete', async () => {
    const dto = bodyOf([
      { workspaceId: 'w1', action: 'transfer', toUserId: 'u2' },
      { workspaceId: 'w2', action: 'delete' }
    ])

    expect(await validate(dto)).toHaveLength(0)
    expect(dto.workspaces?.[0]).toBeInstanceOf(WorkspaceResolutionDto)
  })

  it('accepts exactly 100 entries and refuses 101', async () => {
    const entry = (n: number): unknown => ({ workspaceId: `w${n}`, action: 'delete' })

    expect(await validate(bodyOf(Array.from({ length: 100 }, (_, n) => entry(n))))).toHaveLength(0)
    expect(await validate(bodyOf(Array.from({ length: 101 }, (_, n) => entry(n))))).toHaveLength(1)
  })

  it.each([
    ['a non-array', { workspaceId: 'w1', action: 'delete' }],
    ['an unknown action', [{ workspaceId: 'w1', action: 'archive' }]],
    ['a missing action', [{ workspaceId: 'w1' }]],
    ['a missing workspace id', [{ action: 'delete' }]],
    ['an empty workspace id', [{ workspaceId: '', action: 'delete' }]],
    ['a workspace id over 128 characters', [{ workspaceId: 'w'.repeat(129), action: 'delete' }]],
    ['a workspace id with a control character', [{ workspaceId: 'w\n1', action: 'delete' }]],
    ['an empty receiver', [{ workspaceId: 'w1', action: 'transfer', toUserId: '' }]],
    [
      'a receiver over 128 characters',
      [{ workspaceId: 'w1', action: 'transfer', toUserId: 'u'.repeat(129) }]
    ],
    ['a non-string receiver', [{ workspaceId: 'w1', action: 'transfer', toUserId: 7 }]],
    [
      'a receiver with a control character',
      [{ workspaceId: 'w1', action: 'transfer', toUserId: 'u\t2' }]
    ],
    ['an entry that is not an object', ['w1']]
  ])('refuses %s', async (_label, workspaces) => {
    const errors = await validate(bodyOf(workspaces))

    expect(errors.map((e) => e.property)).toEqual(['workspaces'])
  })
})
