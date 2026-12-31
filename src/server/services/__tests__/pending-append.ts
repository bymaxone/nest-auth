/**
 * @fileoverview An event-store `append` that does not settle until the spec releases it, for the
 * specs that prove a later write never waits for the row. Test-only; excluded from coverage and
 * from the build.
 */

/** An `append` double, the means to settle it, and the means to wait until it was called. */
export interface PendingAppend {
  readonly append: jest.Mock
  /** Resolves every pending append, and every one called after it. */
  release(): void
  /** Resolves once the service has called `append`. */
  reached(): Promise<void>
}

/** An `append` that stays pending until {@link PendingAppend.release} is called. */
export function pendingAppend(): PendingAppend {
  const waiting: Array<() => void> = []
  let released = false
  const append = jest.fn(
    () =>
      new Promise<void>((resolve) => {
        if (released) resolve()
        else waiting.push(resolve)
      })
  )
  const reached = async (): Promise<void> => {
    for (let turn = 0; turn < 200 && append.mock.calls.length === 0; turn += 1) {
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
    if (append.mock.calls.length === 0) throw new Error('the service never called append')
  }
  const release = (): void => {
    released = true
    waiting.splice(0).forEach((resolve) => resolve())
  }
  return { append, release, reached }
}
