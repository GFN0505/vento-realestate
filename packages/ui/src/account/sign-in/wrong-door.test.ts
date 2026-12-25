import { describe, expect, it } from 'vitest'
import { guessOtherDoor, safeSignInAt, wrongDoorFrom } from './wrong-door'

describe('the wrong front door', () => {
  it("links to the other host's sign-in page", () => {
    expect(safeSignInAt('https://admin.realestate.ventoerp.com')).toBe(
      'https://admin.realestate.ventoerp.com/sign-in',
    )
  })

  it('never links to anything but an http(s) origin', () => {
    expect(safeSignInAt('javascript:alert(1)')).toBeNull()
    expect(safeSignInAt('not a url')).toBeNull()
    expect(safeSignInAt(42)).toBeNull()
  })

  it('reads a staff refusal and a customer refusal from the API', () => {
    expect(
      wrongDoorFrom({ code: 'STAFF_ACCOUNT_ELSEWHERE', signInAt: 'http://localhost:5174' }),
    ).toEqual({ account: 'staff', signInAt: 'http://localhost:5174/sign-in' })
    expect(wrongDoorFrom({ code: 'CUSTOMER_ACCOUNT_ELSEWHERE' })).toEqual({
      account: 'customer',
      signInAt: null,
    })
    expect(wrongDoorFrom({ code: 'INVALID_EMAIL_OR_PASSWORD' })).toBeNull()
  })

  it('guesses the sibling host in production and staging, never locally', () => {
    const at = (host: string) => ({ protocol: 'https:', host })
    expect(guessOtherDoor('staff', at('realestate.ventoerp.com')).signInAt).toBe(
      'https://admin.realestate.ventoerp.com/sign-in',
    )
    expect(guessOtherDoor('customer', at('admin.staging.realestate.ventoerp.com')).signInAt).toBe(
      'https://staging.realestate.ventoerp.com/sign-in',
    )
    expect(guessOtherDoor('staff', at('localhost:5173')).signInAt).toBeNull()
    expect(guessOtherDoor('customer', at('localhost:5174')).signInAt).toBeNull()
  })
})
