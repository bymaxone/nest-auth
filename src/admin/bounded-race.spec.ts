import { boundedRace } from './bounded-race'

describe('boundedRace', () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  // Scenario: the work answers before the deadline. Expected: its result, and no timer is left running.
  it('answers what the work returned and clears the timer', async () => {
    const result = await boundedRace(async () => 'done', 1000)

    expect(result).toEqual({ settled: 'done' })
    expect(jest.getTimerCount()).toBe(0)
  })

  // Scenario: the work never answers. Expected: timedOut once the deadline passes, not before.
  it('answers timedOut when the deadline passes first', async () => {
    const pending = boundedRace(() => new Promise<string>(() => undefined), 1000)
    let answered = false
    void pending.then(() => {
      answered = true
    })

    await jest.advanceTimersByTimeAsync(999)
    expect(answered).toBe(false)
    await jest.advanceTimersByTimeAsync(1)

    await expect(pending).resolves.toEqual({ timedOut: true })
    expect(jest.getTimerCount()).toBe(0)
  })

  // Scenario: the work throws. Expected: the same error is rethrown, and the timer is cleared.
  it('rejects with the error of the work', async () => {
    const boom = new Error('boom')

    await expect(
      boundedRace(async () => {
        throw boom
      }, 1000)
    ).rejects.toBe(boom)
    expect(jest.getTimerCount()).toBe(0)
  })

  // Scenario: Promise.race and Promise.resolve are replaced by the host after load. Expected: the answer is unchanged.
  it('does not read the statics of Promise', async () => {
    const race = jest.spyOn(Promise, 'race').mockImplementation(() => {
      throw new Error('replaced')
    })
    const resolve = jest.spyOn(Promise, 'resolve').mockImplementation(() => {
      throw new Error('replaced')
    })
    try {
      await expect(boundedRace(async () => 1, 1000)).resolves.toEqual({ settled: 1 })
    } finally {
      race.mockRestore()
      resolve.mockRestore()
    }
  })
})
