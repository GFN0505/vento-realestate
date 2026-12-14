import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, reservations, units } from '@/db/schema'
import { NIN, type PublicWorld, publicWorld } from '@/public/application.test-world'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createBuyer,
  createCustomRole,
  createKyc,
  createMember,
  createOrganization,
  type TestUser,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { acceptApplication } from './accept'
import { getApplication } from './review-read'

// The review's duplicate panel, scans and the buyer page's "From their application" (plan §4–§6,
// §12): the ID match only with Compliance view; scans as 5-minute downloads with Compliance edit,
// audited, gone once accepted; the buyer page within buyer and application scope.

const ctxOf = (w: PublicWorld, user: TestUser) => contextFor(w.tx, user, w.org, w.storage)

async function submitted(w: PublicWorld, fields?: Record<string, string>) {
  expect((await w.post(fields ? { fields } : {})).status).toBe(303)
  const detail = await getApplication(await ctxOf(w, w.grace.user), w.sent.application.id)
  return { id: detail.id, expectedVersion: detail.version }
}

/** Someone with Sales view only: no Compliance at all. */
async function salesViewer(w: PublicWorld) {
  const role = await createCustomRole(w.tx, w.org, {
    name: 'Sales (read only)',
    permissions: { sales: ['view'] },
  })
  return createMember(w.tx, w.org, { role: 'viewer', roleId: role.id })
}

describe('the duplicate panel', () => {
  it('shows an ID match only to people with Compliance view', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const chidi = await createBuyer(tx, w.org, { name: 'Chidi Eze', phone: '+2348030000001' })
      await createKyc(tx, w.org, chidi, { savedBy: w.grace.user, idType: 'nin', number: NIN })
      const app = await submitted(w)
      const grace = await getApplication(await ctxOf(w, w.grace.user), app.id)
      expect(grace.matches.map((m) => m.matchedOn)).toEqual([['id']])
      const reader = await salesViewer(w)
      const theirs = await getApplication(await ctxOf(w, reader.user), app.id)
      expect(theirs).toMatchObject({ matches: [], kyc: null, kycHidden: true })
    }))
})

describe('the duplicate panel, outside the viewer’s buyers', () => {
  it('never names an ID holder in another project, even one that also matches by phone', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      // Emeka holds the same NIN and the applicant's phone, and is reserving in Parkview.
      const emeka = await createBuyer(tx, w.org, { name: 'Emeka Obi', phone: '+447911123456' })
      await createKyc(tx, w.org, emeka, { savedBy: w.grace.user, idType: 'nin', number: NIN })
      const [pvUnit] = await tx
        .select({ id: units.id })
        .from(units)
        .where(and(eq(units.organizationId, w.org.id), eq(units.projectId, w.pv.id)))
      await tx.insert(reservations).values({
        organizationId: w.org.id,
        projectId: w.pv.id,
        unitId: pvUnit?.id ?? '',
        contactId: emeka.id,
        heldUntil: new Date(Date.now() + 3_600_000),
        createdByUserId: w.grace.user.id,
      })
      const app = await submitted(w)
      // Halima: Sales with Compliance, Victoria Gardens Phase 2 only.
      const halima = await createMember(tx, w.org, { role: 'sales', projectIds: [w.vg.id] })
      const seen = await getApplication(await ctxOf(w, halima.user), app.id)
      expect(seen.matches.length).toBeGreaterThan(0)
      for (const m of seen.matches) {
        expect(m).toMatchObject({
          id: null,
          name: null,
          kind: null,
          roles: [],
          buyerSince: null,
          canOpen: false,
          canCreateAnyway: false,
        })
      }
      expect(seen.matches.flatMap((m) => m.matchedOn).sort()).toEqual(['id', 'phone'])
      expect(JSON.stringify(seen.matches)).not.toContain('Emeka')
      // Grace (every project) sees Emeka, once, on both.
      const grace = await getApplication(await ctxOf(w, w.grace.user), app.id)
      expect(grace.matches).toEqual([
        expect.objectContaining({ id: emeka.id, matchedOn: ['phone', 'id'], canOpen: true }),
      ])
    }))
})

describe('scanLink', () => {
  it('is a 5-minute download for Compliance edit, audited, and gone once accepted', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const app = await submitted(w)
      const { client } = clientAs(tx, w.grace.user, { storage: w.storage })
      const link = await client.sales.applications.scanLink({ id: app.id, kind: 'id_scan' })
      expect(link.url).toContain('response-content-disposition=attachment')
      const events = await tx
        .select({ metadata: auditEvents.metadata, label: auditEvents.targetLabel })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.file.link_issued'),
          ),
        )
      expect(events).toEqual([
        {
          label: 'APP-0001 · Victoria Gardens Phase 2',
          metadata: expect.objectContaining({ kind: 'id_scan' }),
        },
      ])
      await expect(
        client.sales.applications.scanLink({ id: app.id, kind: 'cac_certificate' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const reader = await salesViewer(w)
      await expect(
        clientAs(tx, reader.user, { storage: w.storage }).client.sales.applications.scanLink({
          id: app.id,
          kind: 'id_scan',
        }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await acceptApplication(await ctxOf(w, w.grace.user), { ...app, as: { mode: 'new' } })
      await expect(
        client.sales.applications.scanLink({ id: app.id, kind: 'id_scan' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})

describe('From their application (forBuyer)', () => {
  it('shows an accepted application’s answers and declaration on the buyer page', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const app = await submitted(w)
      const done = await acceptApplication(await ctxOf(w, w.grace.user), {
        ...app,
        as: { mode: 'new' },
      })
      const { client } = clientAs(tx, w.grace.user, { storage: w.storage })
      const mine = await client.sales.applications.forBuyer({ contactId: done.contactId })
      expect(mine.items).toEqual([
        expect.objectContaining({
          id: app.id,
          number: 'APP-0001',
          project: { id: w.vg.id, name: 'Victoria Gardens Phase 2' },
          answers: { v: 1 },
          interest: null,
          declaration: expect.objectContaining({ name: 'Adaeze Okonkwo' }),
        }),
      ])
      expect(mine.items[0]?.declaration.text).toMatch(/^I confirm/)
      expect(JSON.stringify(mine)).not.toContain(NIN)
      // Funmi works only in Parkview: the buyer is hers to see (no sale yet), the application not.
      const funmi = clientAs(tx, w.funmi.user, { storage: w.storage }).client
      expect(
        (await funmi.sales.applications.forBuyer({ contactId: done.contactId })).items,
      ).toEqual([])
      const elsewhere = await createOrganization(tx)
      const stranger = await createBuyer(tx, elsewhere)
      await expect(
        client.sales.applications.forBuyer({ contactId: stranger.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})
