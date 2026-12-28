import { writeFileSync } from 'node:fs'
import { lagosTodayIso } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import { db } from '@/db/client'
import { logger } from '@/lib/logger'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { closeChecklistOf } from '@/modules/ledger/close/checklist-read'
import {
  contextFor,
  createGoodsReceipt,
  createPurchaseOrder,
  createReadyFile,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { financeOverview } from '../overview.service'
import { p95 } from '../perf.test-world'
import { postGrns, REASON, settleCommittedFiles } from './bills.approve.test-world'
import { billsWorld } from './bills.test-world'

// Finance slice 8 plan §11 "Perf", the approval half: approving a 100-line bill (each line taking
// two deliveries) holds the PO and the books row, so it stays within 300 ms; the checklist with
// its eleven items within slice 6's 400 ms and the overview with You owe within 200 ms at p95,
// with those bills approved. Heavy, so it runs alone on demand:
// `PERF=1 pnpm --filter @vento/api exec vitest run bills.perf`.

const LINES = 100
const BILLS = 5
const APPROVE_MS = 300
const CHECKLIST_MS = 400
const OVERVIEW_MS = 200

describe.skipIf(process.env.PERF !== '1')('bills at 100 lines', () => {
  it('approves within 300 ms; checklist and overview within budget', {
    timeout: 600_000,
  }, async () => {
    const w = await db.transaction(async (tx) => {
      const made = await billsWorld(tx)
      await settleCommittedFiles(tx, made.org.id)
      return made
    })
    const vendor = { id: w.bua.id, vatRegistered: true }
    const pos = []
    for (let i = 0; i < BILLS; i++) {
      const po = await db.transaction((tx) =>
        createPurchaseOrder(tx, w.org, w.project, vendor, {
          status: 'approved',
          poDate: '2026-12-01',
          lines: Array.from({ length: LINES }, (_, n) => ({
            description: `Item ${n + 1}`,
            quantity: '10',
            rate: '1000',
          })),
        }),
      )
      const grns: string[] = []
      for (const [day, qty] of [
        ['03', '6'],
        ['05', '4'],
      ] as const) {
        const grn = await db.transaction((tx) =>
          createGoodsReceipt(tx, w.org, po, {
            lines: po.lines.map((l) => ({ poLineId: l.id, accepted: qty })),
            receivedOn: `2026-12-${day}`,
            receivedAt: new Date(`2026-12-${day}T10:00:00Z`),
          }),
        )
        grns.push(grn.id)
      }
      await db.transaction(async (tx) => {
        await postGrns(tx, w, grns)
        await settleCommittedFiles(tx, w.org.id)
      })
      pos.push(po)
    }
    await db.transaction((tx) => seedDefaultRules(tx, w.org.id, w.org.ownerMemberId))
    const bills = clientAs(db, w.tunde.user, { storage: w.storage }).client.finance.bills
    const owner = await contextFor(db, w.org.owner, w.org, w.storage)
    const times: number[] = []
    for (const [i, po] of pos.entries()) {
      const file = await createReadyFile(db, w.org, {
        uploadedBy: w.tunde.user,
        storage: w.storage,
        purpose: 'vendor_invoice',
        originalName: `INV-${i}.pdf`,
      })
      const made = await bills.create({
        ...w.poBill({
          purchaseOrderId: po.id,
          invoiceNumber: `PERF-${i}`,
          invoiceTotal: '1075000.00',
          invoiceFileId: file.id,
        }),
        lines: po.lines.map((l) => ({
          kind: 'po' as const,
          purchaseOrderLineId: l.id,
          quantity: '10',
          rate: '1000',
          vat: 'standard' as const,
          whtCategory: 'supply_goods' as const,
        })),
      })
      const sent = await bills.send({ id: made.id, version: made.version, reason: REASON })
      const started = performance.now()
      await decide(
        owner,
        { requestId: sent.bill.waiting?.requestId ?? '', decision: 'approve' },
        approvalPlugins(),
      )
      times.push(performance.now() - started)
    }
    // Run alone (PERF=1), so the invoices' incoming copies are settled once at the end.
    await db.transaction((tx) => settleCommittedFiles(tx, w.org.id))
    const slowest = Math.max(...times)
    const checklist = await p95(20, () =>
      closeChecklistOf(owner, { entityId: w.victoria.id, through: '2026-12-31' }),
    )
    const overview = await p95(20, () => financeOverview(owner, {}, lagosTodayIso()))
    logger.info('bills perf', { approveMs: times, checklist, overview })
    if (process.env.PERF_OUT) {
      writeFileSync(process.env.PERF_OUT, JSON.stringify({ approveMs: times, checklist, overview }))
    }
    expect(slowest).toBeLessThan(APPROVE_MS)
    expect(checklist).toBeLessThan(CHECKLIST_MS)
    expect(overview).toBeLessThan(OVERVIEW_MS)
  })
})
