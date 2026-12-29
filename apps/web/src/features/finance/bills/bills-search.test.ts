import { describe, expect, it } from 'vitest'
import { PO, PROJECT, VENDOR } from './bill.fixture'
import { billsListInput } from './bills-queries'
import { validateBillsSearch } from './bills-search'

describe('Bills address', () => {
  it('keeps what it knows and drops the rest', () => {
    expect(
      validateBillsSearch({
        chip: 'waiting',
        q: 'bua',
        vendor: VENDOR,
        project: 'not-a-uuid',
        page: '2',
        sheet: 'void',
        edit: '1',
        po: PO,
        extra: 'x',
      }),
    ).toEqual({
      chip: 'waiting',
      q: 'bua',
      vendor: VENDOR,
      project: undefined,
      page: 2,
      sheet: 'void',
      edit: true,
      po: PO,
    })
  })

  it('reads Record payment, Reverse payment with its payment, and ⌘K’s pick', () => {
    expect(validateBillsSearch({ sheet: 'pay' }).sheet).toBe('pay')
    expect(validateBillsSearch({ sheet: 'reverse', payment: PO })).toMatchObject({
      sheet: 'reverse',
      payment: PO,
    })
    expect(validateBillsSearch({ payment: 'nope', pick: 'pay' })).toMatchObject({
      payment: undefined,
      pick: 'pay',
    })
    expect(validateBillsSearch({ pick: 'other' }).pick).toBeUndefined()
  })

  it('leaves To pay, the default chip, out of the address', () => {
    expect(validateBillsSearch({ chip: 'to_pay' }).chip).toBeUndefined()
    expect(validateBillsSearch({ sheet: 'tax' }).sheet).toBeUndefined()
  })

  it('reads the list with To pay by default, and the filters as the server names them', () => {
    expect(billsListInput({ q: 'BILL-0001', project: PROJECT, page: 3 })).toMatchObject({
      chip: 'to_pay',
      search: 'BILL-0001',
      projectId: PROJECT,
      page: 3,
    })
  })
})
