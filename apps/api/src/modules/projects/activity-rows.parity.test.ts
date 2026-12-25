import {
  addDays,
  askActionRule,
  askFreeReasonText,
  askHistoryChanges,
  askHistoryWhat,
  lagosTodayIso,
  projectActivityLine,
} from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { recordAudit } from '@/modules/audit/audit.service'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createCustomRole,
  createMember,
  createOrganization,
  createParcel,
  createPurchaseOrder,
  createVendor,
} from '@/test/factories'
import { reverseGoods } from './goods.service'
import { cementPo, procurementWorld, receive } from './procurement.test-world'
import { projectTarget } from './project-access'
import { projectActivity, projectActivityRows } from './project-activity.service'
import { projectContactNames, projectContactPhrases } from './project-contact-names'
import { addProject, projectsWorld } from './projects.test-world'

// Ask brick 2 (plan §11 *Parity*): the rows seam is what the project's Activity shows, for each
// viewer, after its own filters (Sales' events only with Sales view, a parcel the viewer can't
// see marked hidden). Same events, same order, same who; Ask's allowlisted words equal the
// page's, except that the page also names a PO's vendor, a BoQ's file and a linked parcel, and
// shows a free reason inline (Ask hands it on cleaned, in `reason`).

const T = { timeout: 60_000 }
const FIRST_PAGE = { page: 1, pageSize: 50 }
const ALL = { limit: 50, offset: 0 }
const naira = (a: string) => `₦${a}`
/** A delivery date after any real today: send and create refuse past ones. */
const LATER = '2099-01-01'

/** Metadata the page's words read that Ask's never do: names and file names. */
const NAMED_KEYS = ['vendorName', 'fileName', 'description'] as const

type Row = Awaited<ReturnType<typeof projectActivityRows>>['rows'][number]
type Page = Awaited<ReturnType<typeof projectActivity>>

/** The page's sentence without the names only it shows, as Ask's plus the inline reason. */
function compare(rows: readonly Row[], page: Page): number {
  let named = 0
  for (const [i, r] of rows.entries()) {
    const item = page.items[i]
    expect(askActionRule('project', r.action), r.action).not.toBeNull()
    const values = { before: r.before, after: r.after }
    const what = askHistoryWhat('project', r.action, r.metadata, values)
    const reason = askFreeReasonText(askActionRule('project', r.action), r.metadata)
    const rest = Object.fromEntries(
      Object.entries(r.metadata ?? {}).filter(
        ([k]) => !(NAMED_KEYS as readonly string[]).includes(k),
      ),
    )
    const bare = projectActivityLine({ action: r.action, metadata: rest, ...values }).what
    expect(reason ? `${what} · ${reason}` : what, r.action).toBe(bare)
    if (item?.what !== bare) {
      // Only a name the page adds: the vendor's, the file's, or the linked parcel's.
      expect(item?.what, r.action).toMatch(/BUA|\.xlsx|Plot|Block|family/)
      named += 1
    }
    // Ask's changes are the page's on allowed keys (money aside: Ask formats it in the currency).
    for (const c of askHistoryChanges('project', r.action, r.metadata, values, naira)) {
      if (!c.after?.startsWith('₦') && !c.before?.startsWith('₦')) {
        expect(item?.changes, r.action).toContainEqual(c)
      }
    }
  }
  return named
}

describe('projectActivityRows', T, () => {
  it("is the project's Activity for each viewer: Sales' events and hidden parcels as the page", () =>
    withRollback(async (tx) => {
      const w = await projectsWorld(tx)
      const plot = await createParcel(tx, w.org, {
        entityId: w.parkview.id,
        name: 'Parkview Block B',
      })
      const idu = await createParcel(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Idu family land',
      })
      const p = await w.client.projects.create(
        addProject(w.parkview.id, { parcelIds: [plot.id, idu.id] }),
      )
      await w.client.projects.setStatus({ id: p.id, expectedVersion: 1, status: 'in_construction' })
      await w.client.projects.progress.update({
        projectId: p.id,
        expectedPlanVersion: 1,
        phases: [{ phaseId: p.phases[0]?.id ?? '', percent: 25 }],
      })
      await recordAudit(tx, {
        organizationId: w.org.id,
        action: 'sales.units.created',
        actor: { userId: w.org.owner.id, name: 'Olumide Bankole' },
        target: projectTarget(p),
        metadata: { count: 12, first: 'A-01', last: 'A-12' },
      })
      const siteOnly = await createCustomRole(tx, w.org, {
        name: 'Site engineer',
        permissions: { projects: ['view'] },
      })
      const engineer = await createMember(tx, w.org, { role: 'viewer', roleId: siteOnly.id })
      const expected = [
        { who: w.org.owner, sales: true, hidden: 0 },
        { who: w.funmi.user, sales: true, hidden: 1 },
        { who: engineer.user, sales: false, hidden: 2 },
      ]
      for (const { who, sales, hidden } of expected) {
        const ctx = await contextFor(tx, who, w.org)
        const page = await projectActivity(ctx, { id: p.id, ...FIRST_PAGE })
        const { rows, total } = await projectActivityRows(ctx, { id: p.id, ...ALL })
        expect(total).toBe(page.total)
        expect(rows.map((r) => [r.id, r.at.toISOString(), r.actor, r.action])).toEqual(
          page.items.map((i) => [i.id, i.at, i.actor, i.action]),
        )
        expect(compare(rows, page)).toBe(2 - hidden)
        expect(
          rows.some((r) => r.action === 'sales.units.created'),
          who.name,
        ).toBe(sales)
        expect(rows.filter((r) => r.metadata?.parcelHidden === true)).toHaveLength(hidden)
        // Ask never reads a parcel's name; a hidden parcel's reference is dropped too.
        expect(JSON.stringify(rows)).not.toMatch(/Parkview Block B|Idu family land/)
        for (const r of rows.filter((x) => x.metadata?.parcelHidden === true)) {
          expect(r.metadata?.parcelReference).toBeNull()
        }
      }
      // Every linked parcel's name, hidden or not, is cleaned whole from the project's reasons.
      const phrases = await projectContactPhrases(await contextFor(tx, w.funmi.user, w.org), p.id)
      expect([...phrases].sort()).toEqual(['Idu family land', 'Parkview Block B'])
    }))

  it("matches the page for purchases: a PO's vendor and free reasons stay out of Ask's words", () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const kunle = w.as(w.kunle.user)
      const mr = await kunle.projects.requests.create({
        projectId: w.vg.id,
        neededBy: '2099-01-01',
        lines: [{ description: 'Sharp sand', unit: 'tonne', quantity: '5' }],
      })
      await kunle.projects.requests.cancel({ id: mr.id, reason: 'Ordered by phone from Emeka' })
      const draft = await kunle.projects.po.create(
        cementPo(w, {
          deliverBy: LATER,
          siteContactName: 'Mama Nkechi',
          siteContactPhone: '08031234567',
        }),
      )
      await kunle.projects.po.send({ id: draft.id, expectedVersion: draft.version })
      await kunle.projects.po.cancel({ id: draft.id, reason: 'Call Mama Nkechi on 0803 123 4567' })
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      const got = await receive(w, po)
      const ctx = await w.ctxOf(w.kunle.user)
      await reverseGoods(ctx, { id: got.receipt.id, reason: 'Wrong PO' })

      const page = await projectActivity(ctx, { id: w.vg.id, ...FIRST_PAGE })
      const { rows, total } = await projectActivityRows(ctx, { id: w.vg.id, ...ALL })
      expect(total).toBe(page.total)
      expect(rows.map((r) => r.id)).toEqual(page.items.map((i) => i.id))
      expect(compare(rows, page)).toBe(1)
      expect(rows.map((r) => r.action)).toEqual(
        expect.arrayContaining([
          'projects.request.cancelled',
          'projects.po.created',
          'projects.po.cancelled',
          'projects.goods.received',
          'projects.goods.reversed',
        ]),
      )

      // A person vendor the project never ordered from is cleaned too; an archived one and a
      // company vendor elsewhere aren't read.
      await createVendor(tx, w.org, { kind: 'individual', name: 'Emeka Obi' })
      await createVendor(tx, w.org, { kind: 'individual', name: 'Old Vendor', archived: true })
      await createVendor(tx, w.org, { name: 'Dangote Cement Plc' })
      const names = await projectContactNames(ctx, w.vg.id)
      expect(names).toEqual(expect.arrayContaining(['Mama Nkechi', 'Kunle Ojo', 'Emeka Obi']))
      expect(names.some((n) => n.includes('BUA'))).toBe(true)
      expect(names).not.toContain('Old Vendor')
      expect(names).not.toContain('Dangote Cement Plc')
      expect(await projectContactNames(ctx, w.pv.id)).toEqual(['Emeka Obi'])
    }))

  it('narrows to Lagos days and pages like the page, and is not found outside scope', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const kunle = w.as(w.kunle.user)
      const draft = await kunle.projects.po.create(cementPo(w, { deliverBy: LATER }))
      await kunle.projects.po.update({
        id: draft.id,
        expectedVersion: draft.version,
        deliverBy: '2099-01-02',
      })
      const ctx = await w.ctxOf(w.kunle.user)
      const all = await projectActivityRows(ctx, { id: w.vg.id, ...ALL })
      expect(all.total).toBe(2)
      const today = lagosTodayIso()
      expect(
        await projectActivityRows(ctx, { id: w.vg.id, ...ALL, from: today, to: today }),
      ).toEqual(all)
      const later = { from: addDays(today, 1), to: addDays(today, 2) }
      expect(await projectActivityRows(ctx, { id: w.vg.id, ...ALL, ...later })).toEqual({
        rows: [],
        total: 0,
      })
      const first = await projectActivityRows(ctx, { id: w.vg.id, limit: 1, offset: 0 })
      expect(first).toEqual({ rows: all.rows.slice(0, 1), total: 2 })

      const parkviewOnly = await w.ctxOf(w.funmi.user)
      await expect(
        projectActivityRows(parkviewOnly, { id: w.vg.id, ...ALL }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const other = await createOrganization(tx)
      const outsider = await contextFor(tx, other.owner, other)
      await expect(projectActivityRows(outsider, { id: w.vg.id, ...ALL })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))
})
