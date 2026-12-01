/**
 * @fileoverview The `openapi` group of the module options.
 *
 * @layer Interface
 */

/**
 * The `openapi` option group: how the OpenAPI fragment describes the operations this library
 * mounts.
 */
export interface OpenApiOptionGroup {
  /**
   * How the OpenAPI fragment describes the error responses of the operations this library mounts.
   */
  openapi?: {
    /**
     * The body each error response declares. `'nested'` declares the
     * `{ error: { code, message, details } }` body this library's exception filter writes, which
     * Nest's own handler also writes for this library's exceptions. `'none'` declares no `content`:
     * each status keeps its `description` and `x-bymax-error-codes`. Choose `'none'` when the host
     * registers another exception filter that writes a different body, and let that filter's
     * library document it.
     * Default: `'nested'`
     */
    errorBodies?: 'nested' | 'none'
  }
}
