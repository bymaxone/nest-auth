/**
 * Unit tests for the language helpers of {@link ./email-locale}.
 *
 * A mail is never held back for a language: every way the repository can fail to give a usable
 * tag ends in a send with no locale argument at all.
 *
 * @layer Utility
 */

import { isWellFormedLocale, readLocale, sendWithLocale } from './email-locale'

const REF = { id: 'user-1', tenantId: 'tenant-1' }

describe('isWellFormedLocale', () => {
  it.each([
    'en',
    'pt-BR',
    'zh-Hant-TW',
    'sr-Latn-RS',
    'de-CH-1996',
    'en-US-x-private',
    'en-a-bb',
    'en-x-a'
  ])('accepts %s', (tag) => {
    expect(isWellFormedLocale(tag)).toBe(true)
  })

  it('accepts a tag of exactly 35 characters and refuses one of 36', () => {
    const at = 'en-' + 'a'.repeat(8) + '-' + 'b'.repeat(8) + '-' + 'c'.repeat(8) + '-ddddd'
    expect(at).toHaveLength(35)
    expect(isWellFormedLocale(at)).toBe(true)
    expect(isWellFormedLocale(at + 'd')).toBe(false)
  })

  it.each([
    ['empty', ''],
    ['one letter', 'e'],
    ['an underscore', 'pt_BR'],
    ['a space', 'pt BR'],
    ['a trailing hyphen', 'en-'],
    ['an empty subtag', 'en--US'],
    ['a subtag over eight characters', 'en-abcdefghi'],
    ['more than six subtags after the language', 'en-a-b-c-d-e-f-g'],
    ['an extension singleton with no subtag', 'en-a'],
    ['a private-use singleton with no subtag', 'en-x'],
    ['an extension singleton followed by a singleton', 'en-a-b'],
    ['an extension singleton after a region with no subtag', 'en-US-a'],
    ['an extension singleton after a region, then a singleton', 'en-US-a-b'],
    ['a private-use singleton after a region with no subtag', 'en-US-x'],
    ['markup', 'en<script>'],
    ['a line break', 'en\nBcc: x'],
    ['a number', 42],
    ['null', null]
  ])('refuses %s', (_label, value) => {
    expect(isWellFormedLocale(value)).toBe(false)
  })
})

describe('readLocale', () => {
  it('answers the tag the repository gives', async () => {
    const repo = { getLocale: jest.fn().mockResolvedValue('pt-BR') }

    await expect(readLocale(repo, REF)).resolves.toBe('pt-BR')
    expect(repo.getLocale).toHaveBeenCalledWith(REF)
  })

  it.each([
    ['null', null],
    ['a malformed tag', 'pt_BR'],
    ['an over-long tag', 'en-' + 'a'.repeat(40)],
    ['a non-string', 7]
  ])('answers nothing when the repository gives %s', async (_label, value) => {
    await expect(readLocale({ getLocale: jest.fn().mockResolvedValue(value) }, REF)).resolves.toBe(
      undefined
    )
  })

  it('answers nothing when the read rejects, and when it throws at once', async () => {
    await expect(
      readLocale({ getLocale: jest.fn().mockRejectedValue(new Error('db down')) }, REF)
    ).resolves.toBe(undefined)
    await expect(
      readLocale(
        {
          getLocale: jest.fn(() => {
            throw new Error('sync')
          })
        },
        REF
      )
    ).resolves.toBe(undefined)
  })

  it('answers nothing when the repository has no getLocale', async () => {
    await expect(readLocale({}, REF)).resolves.toBe(undefined)
  })
})

describe('sendWithLocale', () => {
  it('calls send with the tag as its only argument', async () => {
    const send = jest.fn().mockResolvedValue('sent')

    await expect(
      sendWithLocale({ getLocale: jest.fn().mockResolvedValue('de') }, REF, send)
    ).resolves.toBe('sent')
    expect(send.mock.calls).toEqual([['de']])
  })

  it.each([
    ['no getLocale', {}],
    ['a null answer', { getLocale: jest.fn().mockResolvedValue(null) }],
    ['a failing read', { getLocale: jest.fn().mockRejectedValue(new Error('x')) }]
  ])('calls send with no arguments for %s', async (_label, repo) => {
    const send = jest.fn().mockResolvedValue('sent')

    await expect(sendWithLocale(repo, REF, send)).resolves.toBe('sent')
    expect(send.mock.calls).toEqual([[]])
  })

  it('starts the send in the same tick when there is no getLocale', async () => {
    const send = jest.fn().mockResolvedValue(undefined)

    const pending = sendWithLocale({}, REF, send)

    expect(send).toHaveBeenCalledTimes(1)
    await pending
  })

  it('lets a failing send reject to the caller', async () => {
    await expect(
      sendWithLocale({ getLocale: jest.fn().mockResolvedValue('en') }, REF, () =>
        Promise.reject(new Error('smtp'))
      )
    ).rejects.toThrow('smtp')
  })
})
