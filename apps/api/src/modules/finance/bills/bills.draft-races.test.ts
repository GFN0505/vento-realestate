import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { gate, pidOf } from '@/modules/ledger/catch-up/catch-up.committed.test-world'
import { clientAs } from '@/test/router-client'
import { settleCommittedFiles } from './bills.approve.test-world'
import { type BillsWorld, billsWorld } from './bills.test-world'

// Two writers at once on real connections (Finance slice 8 plan §9 "Races": the draft half; the
// approval's are PR 2's). Each test commits its own organization.

const T = { timeout: 120_000 }
const ROUNDS = 4

// The world's delivery-note photos are attached files; settle them in the same commit so the files
// sweep tests never see them (bills.approve.test-world.ts).
const committed = () =>
  db.transaction(async (tx) => {
    const w = await billsWorld(tx)
    await settleCommittedFiles(tx, w.org.id)
    return w
  }) as Promise<BillsWorld>

const bills = (w: BillsWorld) =>
  clientAs(db, w.tunde.user, { storage: w.storage }).client.finance.bills

const outcome = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e: { code?: string; data?: { reason?: string }; message?: string; cause?: unknown }) => {
      const pg = e.cause as { code?: string; message?: string } | undefined
      return e.data?.reason ?? e.code ?? (pg ? `${pg.code} ${pg.message}` : (e.message ?? 'error'))
    },
  )

/** Per delivery line, what live bills take never passes what it accepted. */
async function overTaken(org: string) {
  const r = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from (
      select gl.id from goods_receipt_lines gl
      join vendor_bill_receipt_lines t on t.goods_receipt_line_id = gl.id
      join vendor_bills v on v.id = t.bill_id and v.status <> 'void'
      join goods_receipts g on g.id = gl.receipt_id
      where gl.organization_id = ${org}
      group by gl.id, g.id
      having sum(t.quantity) > gl.quantity_accepted or g.reversed_at is not null
    ) x`)
  return r.rows[0]?.n
}

describe('two drafts at once', () => {
  it('gives the last bags to one of them', T, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const w = await committed()
      const client = bills(w)
      const bill = (invoiceNumber: string) =>
        client.create(w.poBill({ invoiceNumber, invoiceTotal: '12642000' }, { quantity: '1200' }))
      const results = await Promise.all([outcome(bill('A-1')), outcome(bill('B-1'))])
      expect(results.sort()).toEqual(['ok', 'over_unbilled'])
      expect(await overTaken(w.org.id)).toBe(0)
    }
  })

  it('records one invoice once, and numbers without a gap', T, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const w = await committed()
      const client = bills(w)
      const free = () =>
        client.create({
          ...w.poBill(),
          purchaseOrderId: null,
          invoiceTotal: '1000',
          lines: [
            {
              kind: 'project',
              projectId: w.project.id,
              phaseId: w.project.phaseOf('superstructure').id,
              costRole: 'wip_construction',
              description: 'Roofing works',
              amount: '1000',
              vat: 'none',
              noVatReason: 'Exempt supply',
              whtCategory: 'building_construction',
            },
          ],
        })
      const results = await Promise.all([outcome(free()), outcome(free())])
      expect(results.sort()).toEqual(['invoice_exists', 'ok'])
      const next = await client.create(
        w.poBill({ invoiceNumber: 'NEXT', invoiceTotal: '1053500' }, { quantity: '100' }),
      )
      expect(next.number).toBe('BILL-0002')
    }
  })
})

describe('a draft and a reversal of its delivery at once', () => {
  it('lets exactly one win, never both', T, async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const w = await committed()
      const owner = clientAs(db, w.org.owner).client
      const make = () => outcome(bills(w).create(w.poBill()))
      const reverse = () =>
        outcome(owner.projects.goods.reverse({ id: w.grn1.id, reason: 'Wrong delivery note' }))
      const [billed, reversed] = await Promise.all(
        round % 2 === 0 ? [make(), reverse()] : [reverse(), make()].reverse(),
      )
      const pair = `${billed} / ${reversed}`
      expect(['ok / goods_billed', 'over_unbilled / ok'], pair).toContain(pair)
      expect(await overTaken(w.org.id)).toBe(0)
    }
  })
})

/** Waits until some backend is blocked by `holder` (10 s at most). */
async function blockedBy(holder: number) {
  for (let i = 0; i < 500; i++) {
    const { rows } = await db.execute(sql`select 1 from pg_stat_activity
      where wait_event_type = 'Lock' and ${holder}::int = any(pg_blocking_pids(pid))`)
    if (rows.length) return
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error('nothing ever waited on the lock holder')
}

describe('a draft against goods received’s lock order', () => {
  // Goods received and its reversal lock the project, then the PO. A bill's line insert takes a
  // key share on the project (its foreign key), so a bill holding the PO must not be first there.
  it('queues behind a delivery holding the project, without a deadlock', T, async () => {
    const w = await committed()
    const held = gate()
    const release = gate()
    let holder = 0
    const goods = db.transaction(async (t) => {
      holder = await pidOf(t)
      await t.execute(sql`select 1 from projects where id = ${w.project.id} for update`)
      held.open()
      await release.opened
      await t.execute(sql`select 1 from purchase_orders where id = ${w.po.id} for update`)
    })
    const goodsDone = outcome(goods)
    await held.opened
    const bill = outcome(bills(w).create(w.poBill()))
    await blockedBy(holder)
    release.open()
    expect({ goods: await goodsDone, bill: await bill }).toEqual({ goods: 'ok', bill: 'ok' })
  })
})

describe('two saves of one draft at once', () => {
  it('takes one and calls the other stale', T, async () => {
    const w = await committed()
    const client = bills(w)
    const made = await client.create(w.poBill())
    const { entityId: _e, ...fields } = w.poBill({ invoiceTotal: '10535000' }, { quantity: '1000' })
    const save = () => outcome(client.update({ ...fields, id: made.id, version: 1 }))
    expect((await Promise.all([save(), save()])).sort()).toEqual(['ok', 'stale'])
  })
})
