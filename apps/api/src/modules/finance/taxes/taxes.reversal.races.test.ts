import { lagosTodayIso, lockInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { closeChecklistOf } from '@/modules/ledger/close/checklist-read'
import { finishCatchUp } from '@/modules/ledger/close/close.test-world'
import { lockCompany } from '@/modules/ledger/close/lock'
import { contextFor, createMember } from '@/test/factories'
import { approveAs, settleCommittedFiles } from '../bills/bills.approve.test-world'
import { PAID_ON, payAs, payInput } from '../bills/bills.pay.test-world'
import { payBill } from '../bills/pay'
import { emailCreditNotes } from './credit-note-send'
import { recordRemittance } from './remit'
import { remitStart } from './remit-read'
import { reverseRemittance } from './reverse-remittance'
import { WHY } from './taxes.reversal.test-world'
import { accountBill, nrsKey, remitIn, type TaxesWorld, taxesWorld } from './taxes.test-world'

// A remittance's reversal at the same moment as other writes, on real connections (Finance slice
// 10 plan §9 "Races"; decision 0086): its approval against a new remittance of the period, against
// a payment, against the month being locked, and two asks at once. Each test commits its own
// organization; whatever the order, no payment is on two live remittances and no mirror lands in
// a locked month.

const T = { timeout: 120_000 }
const OTHER_PAID_ON = '2026-12-22'

const outcome = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { code?: string; data?: { reason?: string }; message?: string }) =>
      e.data?.reason ?? e.code ?? e.message ?? 'error',
  )

type Committed = {
  w: TaxesWorld
  remittanceId: string
  requestId: string | null
  pay: Awaited<ReturnType<typeof payInput>> | null
}

/**
 * Committed: December's NRS WHT remitted by Tunde on the payments' day; with `ask`, its reversal
 * asked by Tunde; with `paid`, another Lagos Roofing bill (₦1,000,000.00, ₦20,000.00 WHT) paid on
 * 22 Dec; with `open`, that bill approved and its payment's input ready.
 */
async function committed(o: { ask?: boolean; paid?: boolean; open?: boolean } = {}) {
  return (await db.transaction(async (tx) => {
    const w = await taxesWorld(tx)
    await finishCatchUp(tx, w.org.id, w.victoria.id)
    // Someone besides the asker and Tunde (who records) may approve, whoever asks.
    await createMember(tx, w.org, { role: 'finance', name: 'Aisha Bello' })
    const today = lagosTodayIso()
    const out = await recordRemittance(await w.ctx(), remitIn(w, { paidOn: PAID_ON }), today)
    const billId =
      o.paid || o.open
        ? await accountBill(tx, w, {
            number: 'LRC-RACE',
            total: '1000000.00',
            vendorId: w.roofing.id,
          })
        : null
    const input = billId ? await payInput(w, billId, '1000000.00', { paidOn: OTHER_PAID_ON }) : null
    if (o.paid && input) await payAs(tx, w, input, OTHER_PAID_ON)
    let requestId: string | null = null
    if (o.ask) {
      await reverseRemittance(await w.ctx(), { remittanceId: out.remittanceId, reason: WHY })
      const r = await tx.execute<{ id: string }>(sql`select id from approval_requests
        where organization_id = ${w.org.id} and action_key = 'finance.wht_remittance.reverse'
          and status = 'pending'`)
      requestId = r.rows[0]?.id ?? null
    }
    await settleCommittedFiles(tx, w.org.id)
    return { w, remittanceId: out.remittanceId, requestId, pay: o.open ? input : null }
  })) as Committed
}

const ctx = (w: TaxesWorld, who: 'tunde' | 'owner') =>
  contextFor(db, who === 'owner' ? w.org.owner : w.tunde.user, w.org, w.storage)

/** Payments on more than one live remittance, and the reversals written. */
async function facts(orgId: string) {
  const r = await db.execute<{ twice: number; reversals: number }>(sql`
    select
      (select count(*)::int from (select i.payment_id from wht_remittance_items i
        where i.organization_id = ${orgId}
          and not exists (select 1 from wht_remittance_reversals v
            where v.organization_id = i.organization_id and v.remittance_id = i.remittance_id)
        group by i.payment_id having count(*) > 1) t) as twice,
      (select count(*)::int from wht_remittance_reversals
        where organization_id = ${orgId}) as reversals`)
  return r.rows[0]
}

describe('a remittance’s reversal at once with', () => {
  it('a new remittance of the period: never a payment on two live remittances', T, async () => {
    const { w, requestId } = await committed({ ask: true, paid: true })
    if (!requestId) throw new Error('no reversal asked')
    const today = lagosTodayIso()
    const [approved, remitted] = await Promise.all([
      outcome(ctx(w, 'owner').then((c) => approveAs(c, requestId))),
      outcome(
        ctx(w, 'tunde').then((c) =>
          recordRemittance(
            c,
            remitIn(w, {
              paidOn: OTHER_PAID_ON,
              reference: 'NRS-RACE',
              expectedAmount: '20000.00',
              expectedCount: 1,
            }),
            today,
          ),
        ),
      ),
    ])
    expect(approved).toBe('ok')
    // Remitted first: it covers the new payment only. Reversed first: the sheet's ₦20,000.00 is
    // stale (₦912,000.00 over three is left).
    expect(['ok', 'stale']).toContain(remitted)
    expect(await facts(w.org.id)).toMatchObject({ twice: 0, reversals: 1 })
    const start = await remitStart(await ctx(w, 'owner'), { ...nrsKey(w), paidOn: today }, today)
    expect(start).toMatchObject(
      remitted === 'ok' ? { amount: '892000.00', count: 2 } : { amount: '912000.00', count: 3 },
    )
  })

  it('a payment of the period: both land, and everything is to remit', T, async () => {
    const { w, requestId, pay } = await committed({ ask: true, open: true })
    if (!requestId || !pay) throw new Error('no reversal asked or bill open')
    const today = lagosTodayIso()
    const [approved, paid] = await Promise.all([
      outcome(ctx(w, 'owner').then((c) => approveAs(c, requestId))),
      outcome(ctx(w, 'tunde').then((c) => payBill(c, pay, today))),
    ])
    expect([approved, paid]).toEqual(['ok', 'ok'])
    const start = await remitStart(await ctx(w, 'owner'), { ...nrsKey(w), paidOn: today }, today)
    expect(start).toMatchObject({ amount: '912000.00', count: 3 })
  })

  it('the month being locked: the mirror never lands inside the lock', T, async () => {
    const { w, requestId } = await committed({ ask: true })
    if (!requestId) throw new Error('no reversal asked')
    const today = lagosTodayIso()
    const [y, m] = today.split('-').map(Number)
    const through = new Date(Date.UTC(y ?? 0, m ?? 0, 0)).toISOString().slice(0, 10)
    const owner = await ctx(w, 'owner')
    const list = await closeChecklistOf(owner, { entityId: w.victoria.id, through })
    const open = list.items.filter((i) => i.state !== 'done')
    const lock = lockInput.parse({
      entityId: w.victoria.id,
      through,
      seenLockedThrough: null,
      seenOpen: list.open,
      seenItems: open.map((i) => ({ key: i.key, amount: i.amount ?? null })),
      reason: list.open > 0 ? 'Race test' : undefined,
    })
    const [approved, locked] = await Promise.all([
      outcome(ctx(w, 'owner').then((c) => approveAs(c, requestId))),
      // The lock is told the month has ended (the day after it); the mirror reads the clock.
      outcome(
        ctx(w, 'owner').then((c) =>
          lockCompany(c, lock, new Date(Date.UTC(y ?? 0, m ?? 0, 1)).toISOString().slice(0, 10)),
        ),
      ),
    ])
    // Reversed first: the lock lands after it (or sees its checklist moved). Locked first: the
    // mirror would be dated inside the lock, so the request expires.
    expect([
      ['ok', 'ok'],
      ['ok', 'checklist_changed'],
      ['ok', 'lock_changed'],
      ['approval_stale', 'ok'],
    ]).toContainEqual([approved, locked])
    expect(await facts(w.org.id)).toMatchObject({ reversals: approved === 'ok' ? 1 : 0 })
  })

  it('a second ask: one request waits', T, async () => {
    const { w, remittanceId } = await committed()
    const [a, b] = await Promise.all([
      outcome(ctx(w, 'tunde').then((c) => reverseRemittance(c, { remittanceId, reason: WHY }))),
      outcome(ctx(w, 'owner').then((c) => reverseRemittance(c, { remittanceId, reason: WHY }))),
    ])
    expect([a, b].sort()).toEqual(['ok', 'reversal_pending'])
    const requests = await db.execute<{ n: number }>(sql`select count(*)::int as n
      from approval_requests where organization_id = ${w.org.id}
        and action_key = 'finance.wht_remittance.reverse' and status = 'pending'`)
    expect(requests.rows[0]?.n).toBe(1)
  })

  it('its notes being emailed: no note is left queued once reversed', T, async () => {
    const { w, remittanceId, requestId } = await committed({ ask: true })
    if (!requestId) throw new Error('no reversal asked')
    await db.execute(sql`update contacts set email = 'accounts@bua.example'
      where organization_id = ${w.org.id} and id in (${w.bua.id}, ${w.roofing.id})`)
    const [approved, emailed] = await Promise.all([
      outcome(ctx(w, 'owner').then((c) => approveAs(c, requestId))),
      outcome(ctx(w, 'tunde').then((c) => emailCreditNotes(c, { remittanceId }))),
    ])
    expect(approved).toBe('ok')
    // Emailed first: queued, then the reversal stops them. Reversed first: refused.
    expect(['ok', 'remittance_reversed']).toContain(emailed)
    const queued = await db.execute<{ n: number }>(sql`select count(*)::int as n
      from wht_credit_notes where organization_id = ${w.org.id} and email_status = 'queued'`)
    expect(queued.rows[0]?.n).toBe(0)
  })
})
