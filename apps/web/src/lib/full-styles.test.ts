import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { failedStylesheet, withStylesheetRetry } from './full-styles'

const HREF = 'http://localhost:3000/assets/full-abc123.css'
const cssFailure = () => new Error(`Unable to preload CSS for ${HREF}`)

describe('withStylesheetRetry', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    document.head.innerHTML = ''
  })
  afterEach(() => vi.useRealTimers())

  it('reads the failed stylesheet from Vite’s error', () => {
    expect(failedStylesheet(cssFailure())).toBe(HREF)
    expect(failedStylesheet(new Error('Failed to fetch dynamically imported module'))).toBeNull()
  })

  it('removes the dead link and tries again, so the screen waits for its styles', async () => {
    const dead = document.createElement('link')
    dead.rel = 'stylesheet'
    dead.href = HREF
    document.head.append(dead)
    const run = vi.fn().mockRejectedValueOnce(cssFailure()).mockResolvedValueOnce('screen')
    const result = withStylesheetRetry(run)
    await vi.advanceTimersByTimeAsync(0)
    expect(dead.isConnected).toBe(false)
    await vi.advanceTimersByTimeAsync(1_000)
    await expect(result).resolves.toBe('screen')
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('tries again as soon as the signal is back', async () => {
    const run = vi.fn().mockRejectedValueOnce(cssFailure()).mockResolvedValueOnce('screen')
    const result = withStylesheetRetry(run)
    await vi.advanceTimersByTimeAsync(0)
    window.dispatchEvent(new Event('online'))
    await expect(result).resolves.toBe('screen')
  })

  it('gives up after a few tries, and at once when code failed', async () => {
    const run = vi.fn().mockRejectedValue(cssFailure())
    const result = withStylesheetRetry(run)
    const settled = expect(result).rejects.toThrow('Unable to preload CSS')
    await vi.advanceTimersByTimeAsync(15_000)
    await settled
    expect(run).toHaveBeenCalledTimes(5)

    const code = vi.fn().mockRejectedValue(new Error('Failed to fetch'))
    await expect(withStylesheetRetry(code)).rejects.toThrow('Failed to fetch')
    expect(code).toHaveBeenCalledTimes(1)
  })
})
