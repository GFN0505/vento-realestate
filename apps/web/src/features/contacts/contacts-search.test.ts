import { describe, expect, it } from 'vitest'
import { validateContactsSearch } from './contacts-search'

describe('the contacts address', () => {
  it("keeps the directory's role, search, sort and page", () => {
    expect(
      validateContactsSearch({ q: ' eze ', role: 'buyer', sort: 'updated', dir: 'desc', page: 2 }),
    ).toEqual({ q: 'eze', role: 'buyer', sort: 'updated', dir: 'desc', page: 2 })
  })

  it("keeps the profile's sheets and dialogs, and where it was opened from", () => {
    for (const sheet of ['edit', 'kyc', 'add-role', 'verify', 'flag']) {
      expect(validateContactsSearch({ sheet, from: 'buyers' })).toEqual({ sheet, from: 'buyers' })
    }
  })

  it('drops what it does not know, never failing on a hand-edited link', () => {
    expect(
      validateContactsSearch({
        role: 'lead',
        sort: 'phone',
        dir: 'up',
        page: '1',
        sheet: 'delete',
        from: 'home',
        q: 'x'.repeat(61),
      }),
    ).toEqual({})
  })
})
