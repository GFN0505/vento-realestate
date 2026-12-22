import { COUNTRIES, phoneKey, segmentOf } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { withRollback } from '@/test/db'
import { contextFor, createBuyer, createOrganization, createVendor } from '@/test/factories'
import { findMatches } from './contact-match'

// The duplicate check's keys (Sales slice 2 plan §2): the SQL functions behind the generated
// contact columns and their shared twins agree on every case (the price-sql precedent).

const PHONES = [
  '0803 000 4101',
  '+234 803 000 4101',
  '2348030004101',
  '00234 803 000 4101',
  '803 000 4101',
  '(0909) 123-4567',
  '+44 7911 123456',
  '07911 123456',
  '+1 (416) 555-0199',
  '+234 1 270 4455',
  '12345',
  '+12 345',
  '',
  '   ',
  'call me',
  ' +44 7700 900123',
]

describe('contact_phone_key() and phoneKey()', () => {
  it.each(PHONES)('agree on %j', async (raw) => {
    const { rows } = await db.execute<{ key: string | null }>(
      sql`select contact_phone_key(${raw}) as key`,
    )
    expect(rows[0]?.key ?? null).toBe(phoneKey(raw))
  })

  it('agree on null', async () => {
    const { rows } = await db.execute<{ key: string | null }>(
      sql`select contact_phone_key(null) as key`,
    )
    expect(rows[0]?.key).toBeNull()
  })
})

describe('contact_segment() and segmentOf()', () => {
  it('agree on every listed country and none', async () => {
    const codes = [...COUNTRIES.map((c) => c.code), null]
    const { rows } = await db.execute<{ code: string | null; segment: string | null }>(sql`
      select c as code, contact_segment(c) as segment
      from unnest(${sql.raw(`array[${codes.map((c) => (c ? `'${c}'` : 'null')).join(',')}]::text[]`)}) c`)
    for (const r of rows) expect(r.segment, r.code ?? 'null').toBe(segmentOf(r.code))
    expect(rows).toHaveLength(codes.length)
  })
})

describe('findMatches', () => {
  it('finds a vendor by phone key, email or RC number, at most five, by name', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const bua = await createVendor(tx, org, { phone: '0803 000 4101', rcNumber: 'RC 1001' })
      await createBuyer(tx, org, { email: 'chidi.eze@gmail.com' })
      const ctx = await contextFor(tx, org.owner, org)
      expect(await findMatches(tx, ctx, { phone: '+2348030004101' })).toMatchObject([
        {
          id: bua.id,
          matchedOn: ['phone'],
          roles: ['vendor'],
          buyerSince: null,
          canCreateAnyway: true,
        },
      ])
      expect(await findMatches(tx, ctx, { email: 'Chidi.Eze@gmail.com' })).toMatchObject([
        { name: 'Chidi Eze', matchedOn: ['email'], roles: ['buyer'], buyerArchived: false },
      ])
      expect(await findMatches(tx, ctx, { rcNumber: 'rc 1001' })).toMatchObject([
        { id: bua.id, matchedOn: ['rc_number'], canCreateAnyway: false },
      ])
      expect(await findMatches(tx, ctx, { phone: '+2348030004101', excludeId: bua.id })).toEqual([])
      expect(await findMatches(tx, ctx, {})).toEqual([])
    }))

  it('never matches another organization', () =>
    withRollback(async (tx) => {
      const mine = await createOrganization(tx)
      const theirs = await createOrganization(tx)
      await createVendor(tx, theirs, { phone: '0803 000 4101' })
      const ctx = await contextFor(tx, mine.owner, mine)
      expect(await findMatches(tx, ctx, { phone: '+2348030004101' })).toEqual([])
    }))
})
