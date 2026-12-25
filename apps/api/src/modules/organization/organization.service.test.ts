import { FINANCIAL_YEAR_FIXED_MESSAGE } from '@vento/shared'
import { and, asc, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { auditEvents, organizations } from '@/db/schema'
import { uniqueSuffix, withRollback } from '@/test/db'
import {
  contextFor,
  createEntity,
  createMember,
  createOrganization,
  ledgerReady,
  startBooks,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { answerSingleCompany, updateOrganization } from './organization.service'

// Oldest first by id (uuidv7): created_at is the same for every event in one transaction.
const updates = (tx: Parameters<Parameters<typeof withRollback>[0]>[0], orgId: string) =>
  tx
    .select()
    .from(auditEvents)
    .where(
      and(eq(auditEvents.organizationId, orgId), eq(auditEvents.action, 'organization.updated')),
    )
    .orderBy(asc(auditEvents.id))

describe('organization profile', () => {
  it('saves and audits only the fields that changed', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const ctx = await contextFor(tx, org.owner, org)
      await updateOrganization(ctx, {
        name: 'Vento Homes Ltd',
        financialYearStartMonth: 4,
        headOfficeState: 'Lagos',
      })
      const [event] = await updates(tx, org.id)
      expect(event?.before).toEqual({ financialYearStartMonth: 1 })
      expect(event?.after).toEqual({ financialYearStartMonth: 4 })
    }))

  it('refuses an admin limited to one company', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const parkview = await createEntity(tx, org)
      const kunle = await createMember(tx, org, { role: 'admin', entityIds: [parkview.id] })
      await expect(
        clientAs(tx, kunle.user).client.organization.update({ name: 'Mine Ltd' }),
      ).rejects.toMatchObject({
        data: { reason: 'all_entities_required' },
        message:
          'Only people with access to every company can change this. Ask Olumide Bankole (owner).',
      })
      expect(await updates(tx, org.id)).toEqual([])
    }))

  it('records "We only have one company" with who and when, and Undo clears both', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const ctx = await contextFor(tx, org.owner, org)
      await answerSingleCompany(ctx, true)
      await answerSingleCompany(ctx, true)
      const [set] = await tx.select().from(organizations).where(eq(organizations.id, org.id))
      expect(set?.singleCompanyConfirmedByUserId).toBe(org.owner.id)
      expect(set?.singleCompanyConfirmedAt).not.toBeNull()
      await answerSingleCompany(ctx, false)
      const [cleared] = await tx.select().from(organizations).where(eq(organizations.id, org.id))
      expect(cleared).toMatchObject({
        singleCompanyConfirmedAt: null,
        singleCompanyConfirmedByUserId: null,
      })
      const events = await updates(tx, org.id)
      expect(events.map((e) => e.after)).toEqual([
        { singleCompanyConfirmed: true },
        { singleCompanyConfirmed: false },
      ])
    }))

  it('refuses the one-company answer to an admin limited to one company', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const parkview = await createEntity(tx, org)
      const kunle = await createMember(tx, org, { role: 'admin', entityIds: [parkview.id] })
      await expect(
        clientAs(tx, kunle.user).client.checklist.answerSingleCompany({ singleCompany: true }),
      ).rejects.toMatchObject({ data: { reason: 'all_entities_required' } })
    }))
})

describe('organization profile under concurrency', () => {
  it('keeps both of two simultaneous saves of different fields', async () => {
    const org = await createOrganization(db, { name: `Race Org ${uniqueSuffix()}`.slice(0, 60) })
    const admin = await createMember(db, org, { role: 'admin' })
    const client = (user: typeof org.owner) =>
      clientAs(db, user, { activeOrganizationId: org.id }).client
    await Promise.all([
      client(org.owner).organization.update({ financialYearStartMonth: 7 }),
      client(admin.user).organization.update({ headOfficeState: 'Ogun' }),
    ])
    const [row] = await db.select().from(organizations).where(eq(organizations.id, org.id))
    expect(row).toMatchObject({ financialYearStartMonth: 7, headOfficeState: 'Ogun' })
  })
})

// Finance slice 4 owner Q1 (decision 0072): reports roll income into retained earnings at the
// financial year start, so it can't move once any company's books have started.
describe('the financial year once the books start', () => {
  it('moves while no company has started, even with its books set up', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
      await ledgerReady(tx, org)
      const out = await clientAs(tx, org.owner).client.organization.update({
        financialYearStartMonth: 4,
      })
      expect(out.financialYearStartMonth).toBe(4)
    }))

  it('refuses a move once any company has started, and changes nothing', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
      const parkview = await createEntity(tx, org, { name: 'Parkview Homes Ltd' })
      await startBooks(tx, org, parkview.id, { startOn: '2026-11-30' })
      await expect(
        clientAs(tx, org.owner).client.organization.update({
          name: 'Renamed Homes Ltd',
          financialYearStartMonth: 4,
        }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'financial_year_fixed' },
        message: FINANCIAL_YEAR_FIXED_MESSAGE,
      })
      const [row] = await tx.select().from(organizations).where(eq(organizations.id, org.id))
      expect(row).toMatchObject({ financialYearStartMonth: 1 })
      expect(row?.name).not.toBe('Renamed Homes Ltd')
      expect(await updates(tx, org.id)).toEqual([])
    }))

  it('still saves the other fields, and the same month again', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
      await startBooks(tx, org, victoria.id, { startOn: '2026-11-30' })
      const out = await clientAs(tx, org.owner).client.organization.update({
        headOfficeState: 'Ogun',
        financialYearStartMonth: 1,
      })
      expect(out).toMatchObject({ headOfficeState: 'Ogun', financialYearStartMonth: 1 })
    }))
})
