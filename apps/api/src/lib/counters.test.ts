import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createEntity, createOrganization } from '@/test/factories'
import { nextEntityNumber, nextNumber, raiseCounter, raiseEntityCounter } from './counters'

describe('nextNumber', () => {
  it('counts 1, 2, 3 per organization and kind', () =>
    withRollback(async (tx) => {
      const a = await createOrganization(tx)
      const b = await createOrganization(tx, { name: 'Other Developer Ltd' })
      expect(await nextNumber(tx, a.id, 'parcel')).toBe(1)
      expect(await nextNumber(tx, a.id, 'parcel')).toBe(2)
      expect(await nextNumber(tx, b.id, 'parcel')).toBe(1)
      expect(await nextNumber(tx, a.id, 'parcel')).toBe(3)
    }))

  it('continues after a seed raised the counter, and never goes down', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await raiseCounter(tx, org.id, 'parcel', 21)
      await raiseCounter(tx, org.id, 'parcel', 5)
      expect(await nextNumber(tx, org.id, 'parcel')).toBe(22)
    }))
})

describe('nextEntityNumber', () => {
  it('counts 1, 2, 3 per company, so two companies each have a JE-0001', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const a = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
      const b = await createEntity(tx, org, { name: 'Parkview Homes Ltd' })
      expect(await nextEntityNumber(tx, org.id, a.id, 'journal_entry')).toBe(1)
      expect(await nextEntityNumber(tx, org.id, a.id, 'journal_entry')).toBe(2)
      expect(await nextEntityNumber(tx, org.id, b.id, 'journal_entry')).toBe(1)
      expect(await nextEntityNumber(tx, org.id, a.id, 'vendor_bill')).toBe(1)
    }))

  it('gives a rolled-back number back, and continues after a seed raised it', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const a = await createEntity(tx, org)
      await nextEntityNumber(tx, org.id, a.id, 'journal_entry')
      await tx
        .transaction(async (inner) => {
          await nextEntityNumber(inner, org.id, a.id, 'journal_entry')
          throw new Error('posting failed')
        })
        .catch(() => undefined)
      expect(await nextEntityNumber(tx, org.id, a.id, 'journal_entry')).toBe(2)
      await raiseEntityCounter(tx, org.id, a.id, 'journal_entry', 40)
      await raiseEntityCounter(tx, org.id, a.id, 'journal_entry', 5)
      expect(await nextEntityNumber(tx, org.id, a.id, 'journal_entry')).toBe(41)
    }))
})
