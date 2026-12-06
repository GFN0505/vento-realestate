import { describe, expect, it } from 'vitest'
import { validatePoSearch } from './po-search'
import { pid } from './procurement.fixture'

describe("A purchase order's address", () => {
  it('keeps the request, its picked lines and the vendor; drops what it cannot use', () => {
    expect(
      validatePoSearch({ request: pid(1), lines: `${pid(2)},nope,${pid(3)}`, vendor: pid(4) }),
    ).toEqual({
      request: pid(1),
      lines: `${pid(2)},${pid(3)}`,
      vendor: pid(4),
      edit: undefined,
      dialog: undefined,
    })
    expect(validatePoSearch({ lines: pid(2) }).lines).toBeUndefined()
    expect(validatePoSearch({ request: 'x', vendor: 'y' })).toMatchObject({
      request: undefined,
      vendor: undefined,
    })
  })

  it('opens Edit and the close and cancel dialogs from the address', () => {
    expect(validatePoSearch({ edit: '1', dialog: 'close' })).toMatchObject({
      edit: true,
      dialog: 'close',
    })
    expect(validatePoSearch({ edit: 'yes', dialog: 'delete' })).toMatchObject({
      edit: undefined,
      dialog: undefined,
    })
  })
})
