/**
 * @fileoverview The rules the wire-error teardown applies, on hand-built records: an observed code
 * the declaration lacks always fails, and a declared code nothing produced fails only on a run
 * that included every suite.
 *
 * @layer Test
 */
import { compareWireErrors } from '../support/wire-error-check'
import type { DeclaredErrors, ObservedError } from '../support/wire-error-check'

const DECLARED: DeclaredErrors = {
  'POST /login': { '401': ['auth.invalid_credentials'], '403': ['auth.untrusted_origin'] }
}

/** One recorded answer on `POST /login` from an ordinary suite. */
function observed(status: number, code: string, route = '/login'): ObservedError {
  return { method: 'POST', route, status, code, suite: '/repo/test/e2e/login.e2e-spec.ts' }
}

describe('compareWireErrors', () => {
  // A partial run (one suite, `--testPathPattern`) cannot know whether another suite would have
  // produced the declared codes, so it reports none of them missing.
  it('skips the absence check on a partial run', () => {
    expect(compareWireErrors(DECLARED, [observed(401, 'auth.invalid_credentials')], false)).toEqual(
      []
    )
  })

  // The same records on a run that included every suite: the unproduced pair is reported.
  it('applies the absence check on a full run', () => {
    expect(compareWireErrors(DECLARED, [observed(401, 'auth.invalid_credentials')], true)).toEqual([
      'declared POST /login 403 auth.untrusted_origin; observed: never, and no reason in NOT_EXERCISED'
    ])
  })

  // An undeclared code fails on any run, and the line names method, route, status and code,
  // observed against what is declared at that status.
  it('reports an observed code the declaration lacks, on a partial run too', () => {
    expect(compareWireErrors(DECLARED, [observed(401, 'auth.token_invalid')], false)).toEqual([
      'observed POST /login 401 auth.token_invalid (login.e2e-spec.ts); declared at 401: ' +
        '[auth.invalid_credentials]'
    ])
  })

  // The library mounted under a global prefix names the same operation.
  it('matches a route mounted under the /auth prefix', () => {
    expect(
      compareWireErrors(DECLARED, [observed(401, 'auth.invalid_credentials', '/auth/login')], false)
    ).toEqual([])
  })

  // Server errors, the filter's catch-all, routes the library does not mount and suites that plant
  // host exceptions are outside the per-operation declaration.
  it('ignores answers outside the per-operation declaration', () => {
    const foreign = { ...observed(409, 'auth.conflict'), suite: '/x/exception-filter.e2e-spec.ts' }

    expect(
      compareWireErrors(
        DECLARED,
        [
          observed(503, 'auth.service_unavailable'),
          observed(400, 'auth.internal'),
          observed(401, 'auth.token_invalid', '/host'),
          foreign
        ],
        false
      )
    ).toEqual([])
  })

  // A server error an operation declares for itself is compared like any other pair: observed, it
  // satisfies the absence check; a different code at that status stays outside the declaration.
  it('compares a server error the operation declares', () => {
    const declared: DeclaredErrors = {
      'POST /login': { '503': ['auth.tenant_registry_unavailable'] }
    }

    expect(
      compareWireErrors(declared, [observed(503, 'auth.tenant_registry_unavailable')], true)
    ).toEqual([])
    expect(compareWireErrors(declared, [observed(503, 'auth.service_unavailable')], true)).toEqual([
      'declared POST /login 503 auth.tenant_registry_unavailable; observed: never, and no reason in NOT_EXERCISED'
    ])
  })
})
