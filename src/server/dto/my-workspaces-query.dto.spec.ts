/**
 * @fileoverview Tests for the `include` parameter of the caller's own workspace list.
 *
 * @layer Test
 */

import 'reflect-metadata'

import { plainToInstance } from 'class-transformer'
import { validateSync } from 'class-validator'

import { WORKSPACE_CURSOR_MAX_LENGTH } from '../utils/workspace-cursor'
import { MyWorkspacesQueryDto } from './my-workspaces-query.dto'

describe('MyWorkspacesQueryDto include', () => {
  const errors = (query: Record<string, unknown>): string[] =>
    validateSync(plainToInstance(MyWorkspacesQueryDto, query)).map((error) => error.property)

  // Scenario: no include, the one value the route knows, and values it does not.
  // Expected: only `memberCount` or nothing passes, so a probe cannot ask for another expansion.
  it.each([
    [{}, []],
    [{ include: 'memberCount' }, []],
    [{ include: 'members' }, ['include']],
    [{ include: '' }, ['include']]
  ])('reads %j as %j', (query, expected) => {
    expect(errors(query)).toEqual(expected)
  })

  // Scenario: the page parameters on the same DTO. Expected: they are still checked.
  it('keeps the cursor bound of the page query', () => {
    expect(errors({ cursor: 'A'.repeat(WORKSPACE_CURSOR_MAX_LENGTH + 1) })).toEqual(['cursor'])
  })
})
