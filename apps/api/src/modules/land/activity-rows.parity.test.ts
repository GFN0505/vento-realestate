import {
  addDays,
  askActionRule,
  askFreeReasonText,
  askHistoryChanges,
  askHistoryWhat,
  auditWhat,
  lagosTodayIso,
} from '@vento/shared'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { withRollback } from '@/test/db'
import { contextFor, createMember, createOrganization } from '@/test/factories'
import { addParcel, landWorld, recordCaveat } from './land.test-world'
import { parcelActivity, parcelActivityRows } from './land-activity.service'
import { parcelContactNames, parcelContactPhrases, placePhrases } from './parcel-contact-names'

// Ask brick 2 (plan §11 *Parity*): the rows seam is what the parcel's Activity shows, for each
// viewer, after its own filters (edits of only hidden fields left out, hidden keys stripped).
// Same events, same order, same who; Ask's allowlisted words equal the page's except where the
// page adds a name Ask drops (a clearing request's title, a family document's name).

const T = { timeout: 60_000 }
const FIRST_PAGE = { page: 1, pageSize: 50 }
const ALL = { limit: 50, offset: 0 }
const naira = (a: string) => `₦${a}`

/** Actions whose page words carry the request's title, which names the parcel. */
const TITLED: ReadonlySet<string> = new Set([
  'approval.requested',
  'approval.step_approved',
  'approval.approved',
  'approval.rejected',
])

/** The page's words: Ask's, plus the free reason the page shows inline (Ask's `reason`). */
function withInlineReason(
  action: string,
  what: string,
  metadata: Record<string, unknown> | null,
): string {
  const reason = askFreeReasonText(askActionRule('parcel', action), metadata)
  return reason && action.startsWith('land.') ? `${what} · ${reason}` : what
}

/** A parcel with a cost-only edit, documents, a caveat cleared by approval, another refused. */
async function parcelWorld(tx: DbOrTx) {
  const w = await landWorld(tx)
  await seedDefaultRules(tx, w.org.id, w.org.ownerMemberId)
  const aisha = await createMember(tx, w.org, { role: 'finance', name: 'Aisha Bello' })
  const parcel = await w.client.land.parcels.create(
    addParcel(w.lekki.id, { acquisitionCost: '840000000', seller: 'Chief Adebayo Ogunleye' }),
  )
  await w.client.land.parcels.update({
    id: parcel.id,
    expectedVersion: parcel.version,
    acquisitionCost: '850000000',
  })
  const stage = parcel.stages[2]
  await w.client.land.stages.update({
    id: stage?.id ?? '',
    expectedVersion: 1,
    status: 'submitted',
    on: '2026-10-10',
  })
  await w.client.land.documents.upload({
    parcelId: parcel.id,
    type: 'family_receipt',
    name: 'Adeyemi family',
    separate: true,
    fileId: await w.file(),
  })
  const plan = await w.client.land.documents.upload({
    parcelId: parcel.id,
    type: 'survey_plan',
    fileId: await w.file(),
  })
  await w.client.land.documents.removeVersion({
    versionId: plan.version.id,
    reason: 'Wrong scan, Mr Okafor sent it',
  })
  const caveat = await w.client.land.encumbrances.record(recordCaveat(parcel.id, await w.file()))
  const enc = caveat.encumbrances[0]
  await w.client.land.encumbrances.update({
    id: enc?.id ?? '',
    expectedVersion: 1,
    lawyer: 'Adaeze Okoro',
  })
  const asked = await w.client.land.encumbrances.requestClear({
    id: enc?.id ?? '',
    expectedVersion: 2,
    clearedOn: '2026-11-20',
    evidence: { fileId: await w.file() },
    reason: 'Family withdrew the caveat',
  })
  const requestId = asked.pendingRequestId ?? ''
  await w.as(aisha.user).approvals.decide({ requestId, decision: 'approve' })
  await w.as(w.org.owner).approvals.decide({ requestId, decision: 'approve' })
  const second = await w.client.land.encumbrances.record(
    recordCaveat(parcel.id, await w.file(), { reference: 'CV/LAG/2026/200' }),
  )
  const other = second.encumbrances.find((e) => e.status === 'active')
  const refused = await w.client.land.encumbrances.requestClear({
    id: other?.id ?? '',
    expectedVersion: 1,
    clearedOn: '2026-11-21',
    evidence: { fileId: await w.file() },
    reason: 'Settled',
  })
  await w.as(aisha.user).approvals.decide({
    requestId: refused.pendingRequestId ?? '',
    decision: 'reject',
    comment: 'Call Chief Adebayo Ogunleye on 0803 123 4567 first',
  })
  return { ...w, parcel }
}

describe('parcelActivityRows', T, () => {
  it("is the parcel's Activity page for each viewer, and Ask's words match the page's", () =>
    withRollback(async (tx) => {
      const w = await parcelWorld(tx)
      const pm = await createMember(tx, w.org, { role: 'project_manager', name: 'Pat Manager' })
      const seen: Record<string, number> = {}
      let names = 0
      for (const who of [w.ngozi.user, pm.user]) {
        const ctx = await contextFor(tx, who, w.org)
        const page = await parcelActivity(ctx, { id: w.parcel.id, ...FIRST_PAGE })
        const { rows, total } = await parcelActivityRows(ctx, { id: w.parcel.id, ...ALL })
        seen[who.name] = total
        expect(total).toBe(page.total)
        expect(rows.map((r) => [r.id, r.at.toISOString(), r.actor, r.action])).toEqual(
          page.items.map((i) => [i.id, i.at, i.actor, i.action]),
        )
        for (const [i, r] of rows.entries()) {
          const item = page.items[i]
          expect(askActionRule('parcel', r.action), r.action).not.toBeNull()
          const what = askHistoryWhat('parcel', r.action, r.metadata)
          if (TITLED.has(r.action)) {
            expect(item?.what, r.action).toContain('Plot 22, Folu Ayo')
            expect(what, r.action).not.toContain('Plot 22')
          } else {
            // The page's words without a document's name ("family receipt (Adeyemi family)",
            // "Clearance · Caveat · …"), which only the page shows.
            const { documentName, ...rest } = r.metadata ?? {}
            const bare = auditWhat(r.action, { targetLabel: null, metadata: rest })
            expect(withInlineReason(r.action, what, r.metadata), r.action).toBe(bare)
            if (bare !== item?.what) {
              expect(item?.what).toContain(String(documentName))
              names += 1
            }
          }
          // Ask's changes are the page's, on allowed keys only.
          const values = { before: r.before, after: r.after }
          for (const c of askHistoryChanges('parcel', r.action, r.metadata, values, naira)) {
            expect(item?.changes, r.action).toContainEqual(c)
          }
        }
        const text = JSON.stringify(rows)
        expect(text.includes('850000000')).toBe(who === w.ngozi.user)
        // The trail keeps only a marker for the lawyer (security M3), stripped for the PM.
        expect(text.includes('"lawyer"')).toBe(who === w.ngozi.user)
        expect(text).not.toContain('Adaeze Okoro')
      }
      expect(names).toBeGreaterThan(0)
      // The PM doesn't see the cost-only edit nor the lawyer-only edit, on the page or for Ask.
      expect(seen['Pat Manager']).toBe((seen['Ngozi Adeyemi'] ?? 0) - 2)
    }))

  it('narrows to Lagos days and pages like the page, and is not found outside scope', () =>
    withRollback(async (tx) => {
      const w = await landWorld(tx)
      const parcel = await w.client.land.parcels.create(addParcel(w.lekki.id))
      await w.client.land.parcels.update({ id: parcel.id, expectedVersion: 1, notes: 'Fenced' })
      const ctx = await contextFor(tx, w.ngozi.user, w.org)
      const all = await parcelActivityRows(ctx, { id: parcel.id, ...ALL })
      expect(all.total).toBe(2)
      const today = lagosTodayIso()
      const narrowed = await parcelActivityRows(ctx, {
        id: parcel.id,
        ...ALL,
        from: today,
        to: today,
      })
      expect(narrowed).toEqual(all)
      const later = { from: addDays(today, 1), to: addDays(today, 2) }
      expect(await parcelActivityRows(ctx, { id: parcel.id, ...ALL, ...later })).toEqual({
        rows: [],
        total: 0,
      })
      const first = await parcelActivityRows(ctx, { id: parcel.id, limit: 1, offset: 0 })
      expect(first).toEqual({ rows: all.rows.slice(0, 1), total: 2 })

      const parkview = await createMember(tx, w.org, {
        role: 'viewer',
        entityIds: [w.parkview.id],
      })
      const limited = await contextFor(tx, parkview.user, w.org)
      await expect(parcelActivityRows(limited, { id: parcel.id, ...ALL })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      const other = await createOrganization(tx)
      const outsider = await contextFor(tx, other.owner, other)
      await expect(parcelActivityRows(outsider, { id: parcel.id, ...ALL })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))
})

describe('parcelContactNames', T, () => {
  it("reads the seller, claimants, lawyers, issuers and families, and only this parcel's", () =>
    withRollback(async (tx) => {
      const w = await parcelWorld(tx)
      const ctx = await contextFor(tx, w.ngozi.user, w.org)
      const names = await parcelContactNames(ctx, w.parcel.id)
      expect(names).toEqual(
        expect.arrayContaining([
          'Chief Adebayo Ogunleye',
          'Ogunleye family',
          'Adaeze Okoro',
          'Adeyemi family',
        ]),
      )
      expect(new Set(names).size).toBe(names.length)
      const other = await w.client.land.parcels.create(
        addParcel(w.lekki.id, { name: 'Plot 30', seller: 'Bola Ige' }),
      )
      expect(await parcelContactNames(ctx, other.id)).toEqual(['Bola Ige'])
      const elsewhere = await createOrganization(tx)
      expect(
        await parcelContactNames({ db: tx, organizationId: elsewhere.id }, w.parcel.id),
      ).toEqual([])
    }))

  it('gives the parcel’s name and its comma-separated parts as whole phrases', () =>
    withRollback(async (tx) => {
      const w = await landWorld(tx)
      const parcel = await w.client.land.parcels.create(addParcel(w.lekki.id))
      const ctx = await contextFor(tx, w.ngozi.user, w.org)
      expect(await parcelContactPhrases(ctx, parcel.id)).toEqual([
        'Plot 22, Folu Ayo',
        'Plot 22',
        'Folu Ayo',
      ])
      const elsewhere = await createOrganization(tx)
      expect(
        await parcelContactPhrases({ db: tx, organizationId: elsewhere.id }, parcel.id),
      ).toEqual([])
      expect(placePhrases(['Lekki farm', 'Plot 9, Mama Nkechi, ', 'Lekki farm'])).toEqual([
        'Lekki farm',
        'Plot 9, Mama Nkechi,',
        'Plot 9',
        'Mama Nkechi',
      ])
    }))
})
