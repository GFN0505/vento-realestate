import { describe, expect, it } from 'vitest'
import { phoneKey } from './phone'

// The duplicate check's phone key (Sales slice 2 plan §2). The SQL twin contact_phone_key() is
// checked against these same cases in apps/api (contact-match.test.ts).

describe('phoneKey', () => {
  it.each([
    ['0803 000 4101', '2348030004101'],
    ['+234 803 000 4101', '2348030004101'],
    ['2348030004101', '2348030004101'],
    ['00234 803 000 4101', '2348030004101'],
    ['803 000 4101', '2348030004101'],
    ['(0909) 123-4567', '2349091234567'],
    ['+44 7911 123456', '447911123456'],
    ['+1 (416) 555-0199', '14165550199'],
    ['+234 1 270 4455', '23412704455'],
  ])('gives %s the international digits %s', (raw, key) => {
    expect(phoneKey(raw)).toBe(key)
  })

  it('leaves a national number from elsewhere as typed (forms always send E.164)', () => {
    expect(phoneKey('07911 123456')).toBe('07911123456')
  })

  it.each([[null], [undefined], [''], ['   '], ['12345'], ['+12 345'], ['call me']])(
    'gives null for %j',
    (raw) => {
      expect(phoneKey(raw)).toBeNull()
    },
  )
})
