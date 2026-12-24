import { todayInLagos } from '@vento/ui/lib/format'
import { describe, expect, it } from 'vitest'
import { encumbranceFixture } from '../parcel.fixture'
import {
  addDefaults,
  blocksSales,
  editDefaults,
  encumbranceResolver,
  hasChanges,
  recordInput,
  updateInput,
} from './encumbrance-values'

const PARCEL = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'
const FILE = '0193a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5c'

const resolve = async (values: ReturnType<typeof addDefaults>, mode: 'add' | 'edit' = 'add') =>
  encumbranceResolver(values, { mode }, { fields: {}, shouldUseNativeValidation: false })

describe('Add encumbrance values', () => {
  it('starts with no type, served today and the lawyer last used', () => {
    expect(addDefaults('Adebanjo & Co.')).toMatchObject({
      type: '',
      servedOn: todayInLagos(),
      lawyer: 'Adebanjo & Co.',
      blocksSales: false,
    })
  })

  it('blocks sales for every type but a mortgage, and a mortgage only when switched on', () => {
    expect(blocksSales({ type: 'caveat', blocksSales: false })).toBe(true)
    expect(blocksSales({ type: 'mortgage', blocksSales: false })).toBe(false)
    expect(blocksSales({ type: 'mortgage', blocksSales: true })).toBe(true)
  })

  it('becomes a record request with the evidence and empty fields as none', () => {
    const values = { ...addDefaults(null), type: 'lien' as const, claimant: ' Dangote Cement ' }
    expect(recordInput(PARCEL, FILE, values)).toMatchObject({
      parcelId: PARCEL,
      type: 'lien',
      blocksSales: true,
      claimant: ' Dangote Cement ',
      nextOn: null,
      evidence: { fileId: FILE },
    })
  })

  it('asks for the type, who holds it, and a date that isn’t in the future', async () => {
    const result = await resolve({ ...addDefaults(null), servedOn: '2999-01-01' })
    expect(result.errors.type?.message).toBe('Choose what kind of claim this is')
    expect(result.errors.claimant?.message).toBe('Enter who holds the claim, e.g. Ogunleye family')
    expect(result.errors.servedOn?.message).toBe('Enter a date on or before today.')
  })

  it('keeps a next date within a year before it was served', async () => {
    const values = {
      ...addDefaults(null),
      type: 'court_order' as const,
      claimant: 'Ogunbiyi family',
      servedOn: '2026-11-04',
      nextOn: '2025-01-01',
    }
    const result = await resolve(values)
    expect(result.errors.nextOn?.message).toMatch(/no more than 1 year before/)
  })
})

describe('Edit encumbrance values', () => {
  it('sends only what changed, clearing a next date with null', () => {
    const enc = encumbranceFixture()
    const before = editDefaults(enc)
    const after = { ...before, lawyer: 'Olaniwun Ajayi', nextOn: '' }
    expect(hasChanges(after, before)).toBe(true)
    expect(updateInput(enc, 3, after, before)).toEqual({
      id: enc.id,
      expectedVersion: 3,
      lawyer: 'Olaniwun Ajayi',
      nextOn: null,
    })
  })

  it('has nothing to save when only spaces changed', () => {
    const before = editDefaults(encumbranceFixture())
    expect(hasChanges({ ...before, claimant: `${before.claimant} ` }, before)).toBe(false)
  })
})
