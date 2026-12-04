/**
 * @fileoverview The memory ceiling `compare` gives scrypt covers every record the parser admits.
 *
 * @layer Test
 */

import { scryptSync } from 'node:crypto'

import { Test } from '@nestjs/testing'

import { BYMAX_AUTH_BREACH_CHECKER, BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import { PasswordService } from './password.service'

describe('PasswordService.compare memory ceiling', () => {
  // Scenario: a stored record whose working set is 256 MiB, well past the 64 MiB floor and still
  // within the 512 MiB cap the parser admits. Expected: it verifies. Why: the ceiling `compare`
  // gives scrypt is a constant twice that cap, so a record the parser admits is never starved.
  it('verifies a record needing 256 MiB, inside the parser cap', async () => {
    const module = await Test.createTestingModule({
      providers: [
        PasswordService,
        {
          provide: BYMAX_AUTH_OPTIONS,
          useValue: { password: { costFactor: 16_384, blockSize: 8, parallelization: 1 } }
        },
        { provide: BYMAX_AUTH_BREACH_CHECKER, useValue: { isBreached: jest.fn() } }
      ]
    }).compile()
    const service = module.get(PasswordService)
    const salt = Buffer.from('0123456789abcdef')
    const derived = scryptSync('correct-horse', salt, 32, {
      N: 2 ** 18,
      r: 8,
      p: 1,
      maxmem: 1024 * 1024 * 1024
    })
    const record = `$scrypt$ln=18,r=8,p=1$${salt.toString('base64').replace(/=+$/, '')}$${derived
      .toString('base64')
      .replace(/=+$/, '')}`

    expect(await service.compare('correct-horse', record)).toBe(true)
  }, 60_000)
})
