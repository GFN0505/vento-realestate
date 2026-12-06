import { ORPCError } from '@orpc/client'
import { TIN_FOR_PERSON_MESSAGE, type VendorDetail } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  blankVendor,
  createValues,
  fieldRefusal,
  updateValues,
  vendorFields,
} from './vendor-values'

const vendor = {
  id: '0193a000-0000-7000-8000-000000000801',
  version: 3,
  kind: 'company',
  name: 'BUA Distributors Ltd',
  roles: ['vendor'],
  trades: ['cement_blocks'],
  phone: '0803 000 4101',
  email: null,
  address: null,
  rcNumber: 'RC 1029384',
  tin: '20417765-0001',
  vatRegistered: true,
  paymentTerms: '30 days after delivery',
} as unknown as VendorDetail

describe('vendor sheet values', () => {
  it('adds a company with its trades, sending nothing blank', () => {
    const result = createValues({
      ...blankVendor(),
      name: ' Lekki Building Supplies ',
      trades: ['aggregates'],
    })
    expect(result.ok).toBe(true)
  })

  it('says what is missing, field by field', () => {
    const result = createValues({ ...blankVendor(), roles: [] })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.problems).toMatchObject({
      name: 'Enter a name of at least 2 characters',
      roles: 'Choose vendor, contractor or both',
      trades: 'Choose at least one trade',
    })
  })

  it('drops a TIN typed for a person instead of refusing it', () => {
    const result = createValues({
      ...blankVendor(),
      kind: 'individual',
      name: 'Tunde Bakare',
      trades: ['plumbing'],
      tin: '12345678-0001',
    })
    expect(result.ok && result.input.tin).toBe('')
  })

  it('sends only what changed, against the version the sheet saw', () => {
    const initial = vendorFields(vendor)
    const result = updateValues(initial, { ...initial, phone: '', paymentTerms: '14 days' }, vendor)
    expect(result).toEqual({
      ok: true,
      input: { id: vendor.id, expectedVersion: 3, phone: '', paymentTerms: '14 days' },
    })
    const reordered = updateValues(initial, { ...initial, trades: ['cement_blocks'] }, vendor)
    expect(reordered.ok && Object.keys(reordered.input)).toEqual(['id', 'expectedVersion'])
  })

  it('clears the TIN when a company becomes a person', () => {
    const initial = vendorFields(vendor)
    const result = updateValues(initial, { ...initial, kind: 'individual' }, vendor)
    expect(result.ok && result.input).toMatchObject({ kind: 'individual', tin: '' })
  })

  it('puts a taken name or RC number beside its field, with the vendor to open', () => {
    const named = new ORPCError('CONFLICT', {
      message: "There's already a vendor called BUA Distributors Ltd. Open it instead.",
      data: { reason: 'name_taken', vendor: { id: vendor.id, name: vendor.name } },
    })
    expect(fieldRefusal(named)).toEqual({
      field: 'name',
      message: "There's already a vendor called BUA Distributors Ltd.",
      vendor: { id: vendor.id, name: vendor.name },
    })
    const rc = new ORPCError('CONFLICT', {
      message: 'Another contact already uses RC 1029384. Check the number.',
      data: { reason: 'rc_number_taken' },
    })
    expect(fieldRefusal(rc)).toMatchObject({ field: 'rcNumber', vendor: null })
    const tin = new ORPCError('BAD_REQUEST', {
      message: 'x',
      data: { reason: 'tin_not_for_people' },
    })
    expect(fieldRefusal(tin)).toEqual({ field: 'tin', message: TIN_FOR_PERSON_MESSAGE })
    expect(fieldRefusal(new ORPCError('CONFLICT', { data: { reason: 'stale' } }))).toBeNull()
  })
})
