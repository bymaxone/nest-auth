/**
 * @fileoverview The validation pipe is built without Nest loading a validation package.
 *
 * `ValidationPipe` imports `class-validator` and `class-transformer` asynchronously unless it is
 * handed them. Every `createAuthValidationPipe()` call would then start two loads, and one still
 * pending when a test runner tears down ends the process through Nest's `loadPackage`. The pipe
 * therefore passes both packages itself, and a package the caller passes still wins.
 *
 * @layer Test
 */
import * as classValidator from 'class-validator'

import { createAuthValidationPipe } from './auth-validation.pipe'

/** The packages Nest's own `import()` reached, by name. */
const imported: string[] = []

// Nest is an ES module, so its `import('class-validator')` is reached only by the ESM mock registry,
// and `@types/jest` does not declare the call.
const esmMock = (name: string): void =>
  (
    jest as typeof jest & { unstable_mockModule(name: string, factory: () => object): void }
  ).unstable_mockModule(name, () => {
    imported.push(name)
    return jest.requireActual<object>(name)
  })

esmMock('class-validator')
esmMock('class-transformer')

/** Lets an `import()` that was started, and not awaited, reach the registry. */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

describe('createAuthValidationPipe packages', () => {
  it('starts no package load when the pipe is built', async () => {
    createAuthValidationPipe()
    await settle()

    expect(imported).toEqual([])
  })

  it('starts no package load when the caller passes other options', async () => {
    createAuthValidationPipe({ whitelist: false, transform: true })
    await settle()

    expect(imported).toEqual([])
  })

  it('validates with the package a caller passes, not the static one', async () => {
    const validate = jest.fn().mockResolvedValue([])
    const own = { ...classValidator, validate }
    class Dto {
      @classValidator.IsOptional()
      name?: string
    }

    const pipe = createAuthValidationPipe({ validatorPackage: own })
    await pipe.transform({ name: 'ada' }, { type: 'body', metatype: Dto })

    expect(validate).toHaveBeenCalledTimes(1)
    const [validated, validatorOptions] = validate.mock.calls[0] as [Dto, object]
    expect(validated).toBeInstanceOf(Dto)
    expect(validated.name).toBe('ada')
    expect(validatorOptions).toEqual({
      forbidUnknownValues: false,
      whitelist: true,
      forbidNonWhitelisted: true,
      validationError: { target: false }
    })
  })
})
