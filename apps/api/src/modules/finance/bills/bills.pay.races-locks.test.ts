import {
  billInput,
  payBillInput,
  sendBillInput,
  updateVendorTaxInput,
  voidBillInput,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import type { DbOrTx } from '@/db/client'
import { db } from '@/db/client'
import { liveCompany, lockInTx } from '@/modules/ledger/close/lock'
import { contextFor, createReadyFile } from '@/test/factories'
import {
  REASON,
  rulesWorld,
  sentAndApproved,
  settleCommittedFiles,
} from './bills.approve.test-world'
import { BUA_TIN, PAID_ON, TOTAL } from './bills.pay.test-world'
import type { BillsWorld } from './bills.test-world'
import { createBill } from './draft'
import { payBill } from './pay'
import { sendBill } from './send'
import { updateVendorTax } from './vendor-tax'
import { voidBill } from './void'

// Finance slice 9 plan §9 races, the rest: a payment against the month being locked, against
// the vendor's tax details changing, and the payment's lock order (organization → requests →
// books → company-vendor → bill → profile → account) against bills.void, bill approval and the
// approval engine's decide running a void, all at once with no deadlock. Committed worlds.

const T = { timeout: 120_000 }
const ROUNDS = 3
// After December, so December can be locked and a 20 Dec payment is still in the past.
const JAN = '2027-01-05'

const outcome = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { code?: string; data?: { reason?: string }; message?: string }) =>
      e.data?.reason ?? e.code ?? e.message ?? 'error',
  )

const version = async (id: string) =>
  (await db.execute<{ version: number }>(sql`select version from vendor_bills where id = ${id}`))
    .rows[0]?.version ?? 0

const key = (n: string) => `0190a000-0000-7000-8000-${n.padStart(12, '0')}`

const payAll = async (w: BillsWorld, id: string, k: string, today = PAID_ON) =>
  payBill(
    await contextFor(db, w.tunde.user, w.org, w.storage),
    payBillInput.parse({
      billId: id,
      version: await version(id),
      requestKey: k,
      settle: TOTAL,
      paidOn: PAID_ON,
      collectionAccountId: w.wema,
    }),
    today,
  )

async function committed<T>(make: (tx: DbOrTx, w: BillsWorld) => Promise<T>) {
  return (await db.transaction(async (tx) => {
    const w = await rulesWorld(tx)
    await tx.execute(sql`update contacts set tin = ${BUA_TIN}
      where organization_id = ${w.org.id} and id = ${w.bua.id}`)
    const made = await make(tx, w)
    await settleCommittedFiles(tx, w.org.id)
    return { w, made }
  })) as { w: BillsWorld; made: T }
}

/** A ₦1,000.00 bill to BUA on 6100 (no PO), made and sent by Tunde; approved unless `wait`. */
async function smallBill(
  tx: DbOrTx,
  w: BillsWorld,
  n: number,
  wait = false,
): Promise<{ id: string; requestId: string }> {
  const input = w.poBill({
    purchaseOrderId: null,
    invoiceNumber: `LOCKS-${n}`,
    invoiceTotal: '1000.00',
    lines: [
      {
        kind: 'account',
        accountId: await w.accountId('6100'),
        description: 'Billboards',
        amount: '1000.00',
        vat: 'none',
        noVatReason: 'Exempt supply',
        whtCategory: 'other_services',
      },
    ],
  })
  if (!wait) return sentAndApproved(w, tx, input)
  const ctx = await w.ctx()
  const file = await createReadyFile(tx, w.org, {
    uploadedBy: w.tunde.user,
    storage: w.storage,
    purpose: 'vendor_invoice',
    originalName: `LOCKS-${n}.pdf`,
  })
  const made = await createBill(ctx, billInput.parse({ ...input, invoiceFileId: file.id }))
  const sent = await sendBill(
    ctx,
    sendBillInput.parse({ id: made.id, version: made.version, reason: REASON }),
  )
  return { id: made.id, requestId: sent.bill.waiting?.requestId ?? '' }
}

describe('a payment and the month lock', () => {
  it('serialise on the books: a payment never lands in a month already locked', T, async () => {
    for (let i = 0; i < ROUNDS; i += 1) {
      const { w, made: id } = await committed(async (tx, w) => {
        // The test world's books never ran a catch-up; a lock needs it finished.
        await tx.execute(sql`update books_settings set catch_up_started_at = now(), catch_up_total = 0,
          catch_up_finished_at = now()
          where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)
        return (await sentAndApproved(w, tx)).id
      })
      const owner = await contextFor(db, w.org.owner, w.org, w.storage)
      const lock = db.transaction(async (tx) =>
        lockInTx(
          tx,
          owner,
          await liveCompany(tx, owner, w.victoria.id),
          { entityId: w.victoria.id, through: '2026-12-31', seenLockedThrough: null, seenOpen: 0 },
          { items: [], done: 0, open: 0, total: 0 },
          JAN,
        ),
      )
      const [paid, locked] = await Promise.all([
        outcome(payAll(w, id, key(`e${i}01`), JAN)),
        outcome(lock),
      ])
      expect(locked).toBe('ok')
      expect(paid).toMatch(/^(ok|books_locked)$/)
      const order = (
        await db.execute<{ paid_before_lock: boolean | null }>(sql`
          select (select min(p.created_at) from bill_payments p where p.bill_id = ${id})
            < (select min(l.created_at) from period_locks l
                where l.organization_id = ${w.org.id} and l.kind = 'locked') as paid_before_lock`)
      ).rows[0]?.paid_before_lock
      // A payment exists only if it committed before the lock was written.
      expect(order).toBe(paid === 'ok' ? true : null)
    }
  })
})

describe('a payment and the vendor’s tax details', () => {
  it(
    'serialise on the profile: the payment uses one residency or the other, never half',
    T,
    async () => {
      for (let i = 0; i < ROUNDS; i += 1) {
        const { w, made: id } = await committed((tx, w) => sentAndApproved(w, tx).then((b) => b.id))
        const tunde = await contextFor(db, w.tunde.user, w.org, w.storage)
        const profile = (
          await db.execute<{ version: number }>(sql`select version from vendor_profiles
          where organization_id = ${w.org.id} and contact_id = ${w.bua.id}`)
        ).rows[0]?.version
        const [paid, edited] = await Promise.all([
          outcome(payAll(w, id, key(`f${i}01`))),
          outcome(
            updateVendorTax(
              tunde,
              updateVendorTaxInput.parse({
                vendorId: w.bua.id,
                version: profile,
                resident: false,
                state: null,
                smallBusiness: false,
                taxId: { action: 'keep' },
              }),
              PAID_ON,
            ),
          ),
        ])
        expect([paid, edited]).toEqual(['ok', 'ok'])
        const row = (
          await db.execute<{ resident: boolean; wht: string; rate: string }>(sql`
          select p.payee_resident as resident, p.wht_amount::text as wht, w.rate::text as rate
          from bill_payments p join bill_payment_wht w on w.payment_id = p.id
          where p.bill_id = ${id}`)
        ).rows[0]
        // Resident: 2% of ₦19,600,000.00; non-resident: 5%. The stored facts match the rate used.
        expect(row).toEqual(
          row?.resident
            ? { resident: true, wht: '392000.00', rate: '2.0000' }
            : { resident: false, wht: '980000.00', rate: '5.0000' },
        )
      }
    },
  )
})

describe('the lock order', () => {
  it(
    'a payment, a void asked, a bill approved and a void approved at once never deadlock',
    T,
    async () => {
      for (let i = 0; i < ROUNDS; i += 1) {
        const { w, made } = await committed(async (tx, w) => {
          const pay = (await sentAndApproved(w, tx)).id
          const toVoid = (await smallBill(tx, w, 1)).id
          const waiting = await smallBill(tx, w, 2, true)
          const voidLater = (await smallBill(tx, w, 3)).id
          const asked = await voidBill(
            await w.ctx(),
            voidBillInput.parse({
              id: voidLater,
              version: (await w.billRow(voidLater)).version,
              reason: 'Recorded twice.',
            }),
          )
          return {
            pay,
            toVoid,
            waiting: waiting.id,
            approvalId: waiting.requestId,
            voidRequest: asked.bill.voidWaiting?.requestId ?? '',
          }
        })
        const tunde = () => contextFor(db, w.tunde.user, w.org, w.storage)
        const owner = () => contextFor(db, w.org.owner, w.org, w.storage)
        const results = await Promise.all([
          outcome(payAll(w, made.pay, key(`a${i}01`))),
          outcome(
            tunde().then(async (c) =>
              voidBill(
                c,
                voidBillInput.parse({
                  id: made.toVoid,
                  version: await version(made.toVoid),
                  reason: 'Wrong vendor.',
                }),
              ),
            ),
          ),
          outcome(
            owner().then((c) =>
              decide(c, { requestId: made.approvalId, decision: 'approve' }, approvalPlugins()),
            ),
          ),
          outcome(
            owner().then((c) =>
              decide(c, { requestId: made.voidRequest, decision: 'approve' }, approvalPlugins()),
            ),
          ),
        ])
        expect(results).toEqual(['ok', 'ok', 'ok', 'ok'])
        const statuses = await db.execute<{ id: string; status: string }>(sql`
        select id, status::text from vendor_bills where organization_id = ${w.org.id}`)
        const of = (id: string) => statuses.rows.find((r) => r.id === id)?.status
        expect([of(made.pay), of(made.toVoid), of(made.waiting)]).toEqual([
          'paid',
          'approved',
          'approved',
        ])
        expect(statuses.rows.filter((r) => r.status === 'void')).toHaveLength(1)
      }
    },
  )
})
