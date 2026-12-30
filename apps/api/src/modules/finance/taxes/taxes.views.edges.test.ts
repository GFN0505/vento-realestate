import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { closeChecklistOf } from '@/modules/ledger/close/checklist-read'
import { cr, dr, writeEntry } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { createEntity } from '@/test/factories'
import { leftPeriods } from './periods'
import { exportSchedule } from './schedule-export'
import { clearPayments, startBooksLike, writeHistory } from './taxes.history.test-world'
import { REMIT_ON, type TaxesWorld, taxesWorld } from './taxes.test-world'

// Taxes' views at their edges (Finance slice 10 PR 3 fix pass): a payment reversed after the
// span, one account for both WHT roles, two companies taking the open months' two paths, and the
// export's file name for a two-word state. Days are worked out from the period, never the clock.

const T = { timeout: 120_000 }
const DEC_END = '2026-12-31'
const JAN_END = '2027-01-31'

async function accountOf(tx: DbOrTx, orgId: string, code: string) {
  const r = await tx.execute<{ id: string }>(sql`select id from ledger_accounts
    where organization_id = ${orgId} and code = ${code}`)
  const id = r.rows[0]?.id
  if (!id) throw new Error(`no account ${code}`)
  return id
}

async function item(w: TaxesWorld, through: string, key: string) {
  const list = await closeChecklistOf(await w.ctx(w.org.owner), {
    entityId: w.victoria.id,
    through,
  })
  return list.items.find((i) => i.key === key)
}

describe('a payment reversed after the span', () => {
  it('still counts at the span’s end, and is gone from the month after', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const reversedOn = '2027-01-10'
      // BUA's payment reversed on 10 Jan, typed straight in with its 2310 mirror on that day.
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`insert into bill_payment_reversals (organization_id, entity_id,
          payment_id, bill_id, reason, reversed_on, approval_request_id, asked_by_user_id,
          reversed_by_user_id)
        values (${w.org.id}, ${w.victoria.id}, ${w.buaPayment}, ${w.billId}, 'Wrong bill',
          ${reversedOn}, ${randomUUID()}, ${w.org.owner.id}, ${w.org.owner.id})`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const nrs = await accountOf(tx, w.org.id, '2310')
      const payables = await accountOf(tx, w.org.id, '2100')
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: reversedOn,
        lines: [
          dr(nrs, '392000.00', { contactId: w.vendor.id }),
          cr(payables, '392000.00', { contactId: w.vendor.id }),
        ],
      })
      expect(await item(w, DEC_END, 'wht_to_remit')).toMatchObject({
        state: 'done',
        detail: '₦892,000.00 to the NRS by 21 Jan 2027',
      })
      expect(await item(w, DEC_END, 'wht_payable')).toMatchObject({ state: 'done' })
      expect(await item(w, JAN_END, 'wht_to_remit')).toMatchObject({
        state: 'open',
        amount: '500000.00',
        title: 'WHT overdue',
        detail: '₦500,000.00 not remitted by its due date',
      })
      expect(await item(w, JAN_END, 'wht_payable')).toMatchObject({ state: 'done' })
    }),
  )
})

describe('one account for both WHT roles', () => {
  it('holds the account against each vendor’s total to both authorities', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx, { ade: true })
      const nrs = await accountOf(tx, w.org.id, '2310')
      const state = await accountOf(tx, w.org.id, '2315')
      const equity = await accountOf(tx, w.org.id, '3100')
      // Ade's ₦40,000.00 moved from 2315 to 2310, then the state role mapped to 2310 too.
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: '2026-12-21',
        lines: [
          dr(state, '40000.00', { contactId: w.roofer.id }),
          cr(nrs, '40000.00', { contactId: w.roofer.id }),
        ],
      })
      await tx.execute(sql`update ledger_posting_roles set account_id = ${nrs}
        where organization_id = ${w.org.id} and role = 'wht_payable_state'`)
      expect(await item(w, DEC_END, 'wht_payable')).toMatchObject({ state: 'done' })
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: '2026-12-22',
        lines: [dr(equity, '10000.00'), cr(nrs, '10000.00', { contactId: w.roofer.id })],
      })
      expect(await item(w, DEC_END, 'wht_payable')).toMatchObject({
        state: 'open',
        count: 1,
        rows: [{ label: 'Ade Okafor', amount: '10000.00', subscriptionId: null }],
        link: { kind: 'account_ledger', accountId: nrs, accountCode: '2310' },
      })
    }),
  )
})

describe('the open months’ two paths', () => {
  it('reads a recent company from its last three months and an old one over all', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const recent = await createEntity(tx, w.org, { name: 'Recent Homes Ltd' })
      const old = await createEntity(tx, w.org, { name: 'Old Estates Ltd' })
      for (const c of [recent, old]) await startBooksLike(tx, w, c.id)
      await clearPayments(tx, w)
      await writeHistory(tx, w, [
        // Recent: left in December, all of it inside the newest three months.
        { entityId: recent.id, paidOn: '2026-12-10', who: 'nrs', amount: '100.00' },
        { entityId: recent.id, paidOn: '2026-11-10', who: 'Ogun', amount: '50.00' },
        // Old: left in January 2025, a remitted month since, both outside the window.
        { entityId: old.id, paidOn: '2025-01-15', who: 'nrs', amount: '70.00' },
        {
          entityId: old.id,
          paidOn: '2025-03-15',
          who: 'nrs',
          amount: '30.00',
          remittedOn: '2025-04-10',
        },
      ])
      const companies = [
        { id: recent.id, name: recent.name },
        { id: old.id, name: old.name },
      ]
      const rows = await leftPeriods(tx, w.org.id, companies, null, 120)
      const by = (r: (typeof rows)[number]) => [r.entity_id, r.month, r.authority, r.left]
      expect(rows.map(by).sort()).toEqual(
        [
          [recent.id, '2026-12-01', 'nrs', '100.00'],
          [recent.id, '2026-11-01', 'state', '50.00'],
          [old.id, '2025-01-01', 'nrs', '70.00'],
        ].sort(),
      )
    }),
  )
})

describe('the export’s file name', () => {
  it('is a slug for a two-word state', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const file = await exportSchedule(
        await w.ctx(),
        { entityId: w.victoria.id, month: '2026-12', authority: 'state', state: 'Akwa Ibom' },
        REMIT_ON,
      )
      expect(file.name).toBe('wht-schedule-akwa-ibom-2026-12.csv')
    }),
  )
})
