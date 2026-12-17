import { GUARDS_METADATA } from '@nestjs/common/constants'

import { ApiKeyGuard } from '../guards/api-key.guard'
import { API_KEY_ANY_SCOPES_KEY, API_KEY_SCOPES_KEY } from './api-key-scopes.decorator'
import { IS_PUBLIC_KEY } from './public.decorator'
import { ServiceKey, ServiceKeyAny } from './service-key.decorator'

describe('ServiceKey decorator', () => {
  /** Declares the controller class. */
  function defineController() {
    class Controller {
      @ServiceKey('read', 'operate')
      handler(): void {}
    }
    return Controller
  }
  let Controller: ReturnType<typeof defineController>
  // Declared before the tests and not at load, so a decorator that throws fails the tests below rather than the file.
  beforeAll(() => {
    Controller = defineController()
  })

  // It declares the scopes the key must hold.
  it('declares the scopes', () => {
    expect(Reflect.getMetadata(API_KEY_SCOPES_KEY, Controller.prototype.handler)).toEqual([
      'read',
      'operate'
    ])
  })

  // It lets the route past the user JWT guards, which skip a route carrying the public marker.
  it('marks the route as skipping the user JWT guards', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, Controller.prototype.handler)).toBe(true)
  })

  // It binds the key guard itself, so the JWT bypass can never be present without it.
  it('binds the key guard', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, Controller.prototype.handler)).toEqual([
      ApiKeyGuard
    ])
  })

  // It works at class level too, and then applies to every handler.
  it('applies to a class', () => {
    @ServiceKey('admin')
    class Whole {}
    expect(Reflect.getMetadata(API_KEY_SCOPES_KEY, Whole)).toEqual(['admin'])
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, Whole)).toBe(true)
    expect(Reflect.getMetadata(GUARDS_METADATA, Whole)).toEqual([ApiKeyGuard])
  })
})

describe('ServiceKeyAny decorator', () => {
  /** Declares the controller class. */
  function defineController() {
    class Controller {
      @ServiceKeyAny('read', 'operate')
      handler(): void {}

      @ServiceKey('publish-claim')
      @ServiceKeyAny('read', 'operate')
      both(): void {}
    }
    return Controller
  }
  let Controller: ReturnType<typeof defineController>
  beforeAll(() => {
    Controller = defineController()
  })

  it('declares the accepted scopes and no required ones', () => {
    expect(Reflect.getMetadata(API_KEY_ANY_SCOPES_KEY, Controller.prototype.handler)).toEqual([
      'read',
      'operate'
    ])
    expect(Reflect.getMetadata(API_KEY_SCOPES_KEY, Controller.prototype.handler)).toBeUndefined()
  })

  it('skips the user JWT guards and binds the key guard', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, Controller.prototype.handler)).toBe(true)
    expect(Reflect.getMetadata(GUARDS_METADATA, Controller.prototype.handler)).toEqual([
      ApiKeyGuard
    ])
  })

  it('keeps both declarations when stacked with ServiceKey on one route', () => {
    expect(Reflect.getMetadata(API_KEY_SCOPES_KEY, Controller.prototype.both)).toEqual([
      'publish-claim'
    ])
    expect(Reflect.getMetadata(API_KEY_ANY_SCOPES_KEY, Controller.prototype.both)).toEqual([
      'read',
      'operate'
    ])
  })

  it('applies to a class', () => {
    @ServiceKeyAny('admin')
    class Whole {}
    expect(Reflect.getMetadata(API_KEY_ANY_SCOPES_KEY, Whole)).toEqual(['admin'])
  })

  it('throws when it declares no scope', () => {
    expect(() => ServiceKeyAny()).toThrow(/needs at least one scope/)
  })
})
