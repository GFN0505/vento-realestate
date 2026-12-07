import { describe, expect, it, vi } from 'vitest'
import { once } from './once'

describe('once', () => {
  it('runs on the first call only, however many signals arrive', async () => {
    const run = vi.fn(async (_signal: string) => {})
    const shutdown = once(run)

    const first = shutdown('SIGINT')
    const second = shutdown('SIGINT')
    await Promise.all([first, second, shutdown('SIGTERM')])

    expect(run).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledWith('SIGINT')
    expect(second).toBe(first)
  })
})
