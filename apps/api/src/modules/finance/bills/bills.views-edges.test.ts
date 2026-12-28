import { whtAboutText } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { LEDGER_CHECKS } from '@/modules/ledger/close/checklist/checks'
import { TRADE_PAYABLES_CHECK } from '@/modules/ledger/close/checklist/payables'
import type { CloseCheckDef } from '@/modules/ledger/close/checklist/registry'
import { GOODS_UNBILLED_CHECK } from '@/modules/ledger/close/checklist/unbilled'
import { closeChecklistOf } from '@/modules/ledger/close/checklist-read'
import { withRollback } from '@/test/db'
import { contextFor, createMember, createOrganization, setOverride } from '@/test/factories'
import { financeOverview } from '../overview.service'
import { rulesWorld, sentAndApproved } from './bills.approve.test-world'
import { auditActions, type RulesWorld, waiting } from './bills.edges.test-world'
import { whtPreviewOf } from './wht-preview'

// What reads bills (slice 8 plan §5): the close checks, the invoice link, the PO's Billed,
// You owe and the WHT preview.

const T = { timeout: 120_000 }
const WHY = 'Entered against the wrong order.'

async function checks(tx: DbOrTx, w: RulesWorld, through: string) {
  const l = await closeChecklistOf(await contextFor(tx, w.org.owner, w.org), {
    entityId: w.victoria.id,
    through,
  })
  const by = (key: string) => l.items.find((i) => i.key === key)
  return { by, waiting: l.waiting }
}

/** One check as at any day (the checklist itself takes month-ends only). */
async function checkAt(tx: DbOrTx, w: RulesWorld, def: CloseCheckDef, through: string) {
  const ctx = await w.ctx(w.org.owner)
  return def.run(tx, {
    organizationId: w.org.id,
    entityId: w.victoria.id,
    companyName: 'Victoria Gardens Dev. Ltd',
    span: { from: '2026-12-01', through, label: 'December 2026' },
    startOn: '2026-11-30',
    viewer: ctx.member,
  })
}

const voidIt = async (w: RulesWorld, id: string) => {
  const row = await w.billRow(id)
  await w.client().finance.bills.void({ id, version: row.version, reason: WHY })
}

describe('goods received and not billed, 60 days', () => {
  it('a delivery of 3 Dec is not listed at 59 days and is at 60', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      expect(await checkAt(tx, w, GOODS_UNBILLED_CHECK, '2027-01-31')).toMatchObject({
        state: 'done',
        count: 0,
      })
      expect(await checkAt(tx, w, GOODS_UNBILLED_CHECK, '2027-02-01')).toMatchObject({
        state: 'open',
        count: 1,
        amount: '11760000.00',
      })
    }),
  )

  it('a part-billed delivery lists what is left, and all of it again after a void', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id } = await sentAndApproved(
        w,
        tx,
        w.poBill({ invoiceTotal: '10535000.00' }, { quantity: '1000' }),
      )
      expect((await checks(tx, w, '2027-02-28')).by('goods_unbilled')).toMatchObject({
        count: 2,
        amount: '9800000.00',
      })
      await voidIt(w, id)
      expect((await checks(tx, w, '2027-02-28')).by('goods_unbilled')).toMatchObject({
        count: 2,
        amount: '19600000.00',
      })
    }),
  )
})

describe('2100 and 2120 as at a day around a bill and its void', () => {
  it.each(['2026-12-09', '2026-12-10', '2026-12-20', '2027-01-31'])(
    'both agree as at %s',
    T,
    (through) =>
      withRollback(async (tx) => {
        const w = await rulesWorld(tx)
        const { id } = await sentAndApproved(w, tx)
        await voidIt(w, id)
        for (const def of [TRADE_PAYABLES_CHECK, LEDGER_CHECKS.goods_not_billed]) {
          expect(await checkAt(tx, w, def, through)).toMatchObject({ state: 'done' })
        }
      }),
  )
})

describe('a waiting bill in a month being locked', () => {
  it('is listed for its company only while its request is in time', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const b = await waiting(w)
      const has = async () =>
        (await checks(tx, w, '2026-12-31')).waiting.some((x) => x.kind === 'bill')
      expect(await has()).toBe(true)
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update approval_requests set created_at = now() - interval '8 days',
        expires_at = now() - interval '1 day' where id = ${b.requestId}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      expect(await has()).toBe(false)
    }),
  )
})

describe('the invoice link', () => {
  it('is refused across organizations, to Sales and with the feature off, unaudited', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const b = await waiting(w)
      const other = await createOrganization(tx)
      const sales = await createMember(tx, w.org, { role: 'sales' })
      const site = await createMember(tx, w.org, { role: 'finance', projectIds: [w.project.id] })
      for (const [user, code] of [
        [other.owner, 'NOT_FOUND'],
        [site.user, 'NOT_FOUND'],
        [sales.user, 'FORBIDDEN'],
      ] as const) {
        await expect(w.client(user).finance.bills.invoiceLink({ id: b.id })).rejects.toMatchObject({
          code,
        })
      }
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.vendor_bills', enabled: false })
      await expect(w.client().finance.bills.invoiceLink({ id: b.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      expect(await auditActions(tx, w.org.id, b.id)).not.toContain(
        'finance.bill.invoice_link_issued',
      )
    }),
  )

  it('still downloads a void bill’s invoice', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const b = await waiting(w)
      await voidIt(w, b.id)
      await expect(w.client().finance.bills.invoiceLink({ id: b.id })).resolves.toMatchObject({
        fileName: 'BILL-0001 · BUA-INV-55821',
      })
    }),
  )
})

describe('the PO’s Billed', () => {
  it('counts neither waiting nor void bills, and is null without vendor bills', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const po = () => w.client(w.org.owner).projects.po.get({ id: w.po.id })
      const none = { amount: '0.00', lines: [] }
      await waiting(w, w.poBill({ invoiceTotal: '105350.00' }, { quantity: '10' }))
      expect((await po()).billed).toEqual(none)
      const { id } = await sentAndApproved(
        w,
        tx,
        w.poBill({ invoiceNumber: 'B-2', invoiceTotal: '105350.00' }, { quantity: '10' }),
      )
      expect((await po()).billed?.amount).toBe('98000.00')
      await voidIt(w, id)
      expect((await po()).billed).toEqual(none)
      const other = await createOrganization(tx)
      await expect(w.client(other.owner).projects.po.get({ id: w.po.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.vendor_bills', enabled: false })
      expect((await po()).billed).toBeNull()
    }),
  )
})

describe('You owe at its edges', () => {
  it('due in exactly 7 days and due today are this week, not overdue', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      await sentAndApproved(w, tx)
      const ctx = await w.ctx(w.org.owner)
      for (const today of ['2027-01-02', '2027-01-09']) {
        expect((await financeOverview(ctx, {}, today)).youOwe).toMatchObject({
          dueThisWeek: { count: 1 },
          overdue: { count: 0 },
        })
      }
    }),
  )

  it('shows nothing to another organization, another company’s member, or after a void', T, () =>
    withRollback(async (tx) => {
      const w = await rulesWorld(tx)
      const { id } = await sentAndApproved(w, tx)
      const day = '2027-01-10'
      const other = await createOrganization(tx)
      const theirs = await contextFor(tx, other.owner, other)
      expect((await financeOverview(theirs, {}, day)).youOwe?.count ?? 0).toBe(0)
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const hers = await w.ctx(kemi.user)
      for (const input of [{}, { entityId: w.victoria.id }]) {
        expect((await financeOverview(hers, input, day)).youOwe).toMatchObject({
          count: 0,
          amountNgn: '0.00',
          byEntity: [],
        })
      }
      await voidIt(w, id)
      const owner = await w.ctx(w.org.owner)
      expect((await financeOverview(owner, {}, day)).youOwe).toMatchObject({ count: 0 })
    }),
  )
})

describe('WHT preview edges', () => {
  const lines = [{ position: 1, whtCategory: 'supply_goods' as const, amount: '1000.00' }]

  it('a non-resident without a TIN pays the non-resident rate doubled', T, () =>
    withRollback(async (tx) => {
      const p = await whtPreviewOf(tx, { resident: false, taxId: null }, lines, '2026-12-28')
      expect(p.lines[0]).toMatchObject({ rate: '10.0000', amount: '100.00', doubled: true })
    }),
  )

  it('without a TIN before the doubling rule exists it is missing, never 0%', T, () =>
    withRollback(async (tx) => {
      const p = await whtPreviewOf(tx, { resident: true, taxId: null }, lines, '2024-12-31')
      expect(p.lines[0]).toMatchObject({ rate: null, amount: null, missing: true })
      expect(whtAboutText('supply_goods', null, null, true)).not.toMatch(/\b0(\.0+)?%|₦0/)
    }),
  )

  it('only None lines give no lines and a nil total', T, () =>
    withRollback(async (tx) => {
      const none = [{ position: 1, whtCategory: 'none' as const, amount: '1000.00' }]
      const p = await whtPreviewOf(tx, { resident: true, taxId: null }, none, '2026-12-28')
      expect(p).toMatchObject({ lines: [], total: '0.00' })
    }),
  )
})
