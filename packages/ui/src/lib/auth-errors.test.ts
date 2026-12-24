import { AUTH_ERROR_MESSAGES } from '@vento/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { authErrorMessage, retryAfterHeader, toAuthFailure } from './auth-errors'

afterEach(() => {
  vi.useRealTimers()
})

describe('toAuthFailure', () => {
  it('waits until the lock ends when the account is locked', () => {
    const lockedUntil = '2026-11-25T09:45:00.000Z'
    const failure = toAuthFailure({ status: 429, code: 'ACCOUNT_LOCKED', lockedUntil }, 'two-step')

    expect(failure).toMatchObject({ kind: 'locked', lockedBy: 'codes' })
    expect(failure.until).toBe(Date.parse(lockedUntil))
  })

  it('blames passwords for a lock on the sign-in step', () => {
    const failure = toAuthFailure({ status: 429, code: 'ACCOUNT_LOCKED' }, 'sign-in')

    expect(failure.lockedBy).toBe('passwords')
    expect(failure.until).toBeGreaterThan(Date.now())
  })

  it('uses the retry header for a rate limit without a code', () => {
    vi.useFakeTimers({ now: 1_000_000 })
    const failure = toAuthFailure({ status: 429, message: 'Too many requests' }, 'sign-in', 42)

    expect(failure).toMatchObject({ kind: 'rate-limited', until: 1_042_000 })
    expect(failure.message).toBe('Too many tries. Wait a minute and try again.')
  })

  it('marks a wrong email or password so the screen can offer a reset', () => {
    const failure = toAuthFailure({ status: 401, code: 'INVALID_EMAIL_OR_PASSWORD' }, 'sign-in')

    expect(failure).toMatchObject({ kind: 'wrong-password', until: null })
  })

  it("names the admin address for a staff account's right password at the customer door", () => {
    const failure = toAuthFailure(
      {
        status: 403,
        code: 'STAFF_ACCOUNT_ELSEWHERE',
        message: 'This is a Vento Real Estate staff account. Sign in at admin.example.ng.',
        signInAt: 'https://admin.example.ng',
      },
      'sign-in',
    )

    expect(failure).toMatchObject({
      kind: 'wrong-door',
      door: { account: 'staff', signInAt: 'https://admin.example.ng/sign-in' },
    })
  })
})

describe('retryAfterHeader', () => {
  it('reads seconds from X-Retry-After and ignores junk', () => {
    expect(retryAfterHeader(new Headers({ 'X-Retry-After': '37' }))).toBe(37)
    expect(retryAfterHeader(new Headers({ 'X-Retry-After': 'soon' }))).toBeNull()
    expect(retryAfterHeader(new Headers())).toBeNull()
  })
})

describe('authErrorMessage', () => {
  it('asks a super-admin for a fresh code or passkey, never just the password', () => {
    const error = { code: 'SECOND_FACTOR_REQUIRED', status: 403 }
    expect(authErrorMessage(error, 'sign-in')).toBe(AUTH_ERROR_MESSAGES.SECOND_FACTOR_REQUIRED)
  })
})
