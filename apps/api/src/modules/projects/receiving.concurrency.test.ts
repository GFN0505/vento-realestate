import { randomUUID } from 'node:crypto'
import { lagosTodayIso, receiveGoodsInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { type DbOrTx, db } from '@/db/client'
import { goodsReceiptLines, goodsReceipts } from '@/db/schema'
import { isGuardViolation } from '@/lib/errors'
import { createMemoryStorage } from '@/storage/memory-driver'
import { uniqueSuffix } from '@/test/db'
import {
  contextFor,
  createEntity,
  createGoodsReceipt,
  createMember,
  createOrganization,
  createPhotoFiles,
  createProject,
  createPurchaseOrder,
  createVendor,
} from '@/test/factories'
import { receiveGoods, reverseGoods } from './goods.service'
import { afterApproval } from './procurement.test-world'

// Real commits on separate pool connections (plan §12): two receipts racing for the last 400 bags,
// the same phone save sent twice at once, and a reversal racing a receipt. "Now" is an hour after
// the PO's own approval, so the Lagos time of day can't matter. Each test makes its own
// organization.

async function freshOrder(options: { twoLines?: boolean } = {}) {
  const org = await createOrganization(db, { name: `Race GRNs ${uniqueSuffix()}`.slice(0, 80) })
  const entity = await createEntity(db, org, { name: 'Victoria Gardens Dev. Ltd' })
  const kunle = await createMember(db, org, { role: 'project_manager', name: 'Kunle Ojo' })
  const project = await createProject(db, org, { entityId: entity.id, status: 'in_construction' })
  const vendor = await createVendor(db, org)
  // 2,000 bags at ₦9,800, approved.
  const po = await db.transaction((tx) =>
    createPurchaseOrder(tx, org, project, vendor, {
      status: 'approved',
      lines: options.twoLines
        ? [{}, { description: 'Sharp sand', unit: 'tonne', quantity: '100', rate: '18000' }]
        : undefined,
    }),
  )
  const storage = createMemoryStorage()
  const now = afterApproval(po)
  const ctx = () => contextFor(db, kunle.user, org, storage)
  const receiveBags = async (accepted: string, clientId: string = randomUUID()) => {
    const photo = await createPhotoFiles(db, org, {
      uploadedBy: kunle.user,
      storage,
      purpose: 'delivery_note',
    })
    const input = receiveGoodsInput.parse({
      clientId,
      expectedUserId: kunle.user.id,
      purchaseOrderId: po.id,
      receivedOn: lagosTodayIso(now),
      savedOnDeviceAt: now.toISOString(),
      queued: false,
      signedForBy: 'Kunle Ojo',
      lines: [{ poLineId: po.lines[0]?.id, accepted }],
      photos: [photo],
    })
    return receiveGoods(await ctx(), input, now)
  }
  return { org, po, kunle, now, ctx, receiveBags }
}

const outcome = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled'
    ? 'ok'
    : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason ?? ''}`

/** What counts at this moment: Σ accepted on receipts not reversed, the PO's status, receipts. */
async function standing(poId: string) {
  const { rows } = await db.execute<{ accepted: string; status: string; receipts: string }>(sql`
    select
      (select coalesce(sum(gl.quantity_accepted), 0)::numeric(14,3)::text from goods_receipt_lines gl
        join goods_receipts r on r.id = gl.receipt_id
        where gl.purchase_order_id = ${poId} and r.reversed_at is null) as accepted,
      (select status::text from purchase_orders where id = ${poId}) as status,
      (select count(*)::text from goods_receipts where purchase_order_id = ${poId}) as receipts`)
  return rows[0]
}

/** A receipt and its 400-bag line written as the table owner would, with its own reference. */
async function createReceiptRow(
  tx: DbOrTx,
  w: Awaited<ReturnType<typeof freshOrder>>,
  reference: string,
) {
  const [receipt] = await tx
    .insert(goodsReceipts)
    .values({
      organizationId: w.org.id,
      entityId: w.po.entityId,
      projectId: w.po.projectId,
      purchaseOrderId: w.po.id,
      vendorId: w.po.vendorId,
      reference,
      clientId: randomUUID(),
      receivedOn: lagosTodayIso(w.now),
      signedForBy: 'Site storekeeper',
      recordedByUserId: w.kunle.user.id,
      savedOnDeviceAt: w.now,
      receivedAt: w.now,
    })
    .returning({ id: goodsReceipts.id })
  await tx.insert(goodsReceiptLines).values({
    organizationId: w.org.id,
    receiptId: receipt?.id ?? '',
    purchaseOrderId: w.po.id,
    purchaseOrderLineId: w.po.lines[0]?.id ?? '',
    quantityAccepted: '400',
    rate: '9800',
    value: '3920000.00',
  })
}

// Each test commits a fresh organization on the shared pool: generous under a loaded suite run.
const RACES = { timeout: 30_000 }

describe('goods received under concurrent requests', RACES, () => {
  it('lets one of two receipts take the last 400 bags; the other is told none are left', async () => {
    const w = await freshOrder()
    await w.receiveBags('1600')
    const results = await Promise.allSettled([w.receiveBags('400'), w.receiveBags('400')])
    // The winner completes the PO; the loser is answered per line ("Only 0 bags are left…"), so
    // the phone keeps it with Edit and send again, not as a closed PO.
    expect(results.map(outcome).sort()).toEqual(['CONFLICT:over_receipt', 'ok'])
    expect(await standing(w.po.id)).toEqual({
      accepted: '2000.000',
      status: 'received',
      receipts: '2',
    })
  })

  it('refuses over-receipt for a line when the PO has other lines still open', async () => {
    const w = await freshOrder({ twoLines: true })
    await w.receiveBags('1600')
    const results = await Promise.allSettled([w.receiveBags('400'), w.receiveBags('400')])
    expect(results.map(outcome).sort()).toEqual(['CONFLICT:over_receipt', 'ok'])
    expect((await standing(w.po.id))?.accepted).toBe('2000.000')
  })

  it('has the database refuse the second of two callers that skipped the service lock', async () => {
    const w = await freshOrder()
    await createGoodsReceipt(db, w.org, w.po, { lines: [{ accepted: '1600' }] })
    const insert = (tx: DbOrTx, reference: string) => createReceiptRow(tx, w, reference)
    let firstHasInserted: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      firstHasInserted = resolve
    })
    // The first holds its 400 uncommitted for a while; without the PO row lock the second would
    // read 1,600 and pass too.
    const first = db.transaction(async (tx) => {
      await insert(tx, 'GRN-9001')
      firstHasInserted()
      await tx.execute(sql`select pg_sleep(0.5)`)
    })
    await gate
    const second = db.transaction((tx) => insert(tx, 'GRN-9002'))
    const results = await Promise.allSettled([first, second])
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'rejected'])
    expect(
      isGuardViolation((results[1] as PromiseRejectedResult).reason, 'goods_receipt_within_order'),
    ).toBe(true)
    expect((await standing(w.po.id))?.accepted).toBe('2000.000')
  })

  it('lets the larger of two receipts racing for the last bags win only when it fits', async () => {
    const w = await freshOrder()
    await w.receiveBags('1600')
    const results = await Promise.allSettled([w.receiveBags('300'), w.receiveBags('250')])
    // 300 + 250 > 400: one of them fits, the other doesn't, whichever came first.
    expect(results.map(outcome).sort()).toEqual(['CONFLICT:over_receipt', 'ok'])
    const after = await standing(w.po.id)
    expect(['1900.000', '1850.000']).toContain(after?.accepted)
    expect(after?.status).toBe('partially_received')
  })

  it('stores one receipt when the same phone save arrives twice at once', async () => {
    const w = await freshOrder()
    const clientId = randomUUID()
    const results = await Promise.all([
      w.receiveBags('500', clientId),
      w.receiveBags('500', clientId),
    ])
    expect(results.map((r) => r.replayed).sort()).toEqual([false, true])
    expect(new Set(results.map((r) => r.receipt.id)).size).toBe(1)
    expect(await standing(w.po.id)).toEqual({
      accepted: '500.000',
      status: 'partially_received',
      receipts: '1',
    })
  })

  it('keeps the PO’s status and accepted quantity in step when a reversal races a receipt', async () => {
    const w = await freshOrder()
    const first = await createGoodsReceipt(db, w.org, w.po, {
      lines: [{ accepted: '1600' }],
      recordedBy: w.kunle.user,
      receivedAt: w.po.approvedAt ?? new Date(),
    })
    await db.execute(
      sql`update purchase_orders set status = 'partially_received' where id = ${w.po.id}`,
    )
    const reverse = async () =>
      reverseGoods(await w.ctx(), { id: first.id, reason: 'Entered on the wrong PO' })
    const results = await Promise.allSettled([reverse(), w.receiveBags('2000')])
    // Reversed first: the 2,000 fit. Received first: only 400 were left, so 2,000 are refused.
    expect(outcome(results[0] as PromiseSettledResult<unknown>)).toBe('ok')
    const received = outcome(results[1] as PromiseSettledResult<unknown>)
    const after = await standing(w.po.id)
    if (received === 'ok') {
      expect(after).toMatchObject({ accepted: '2000.000', status: 'received' })
    } else {
      expect(received).toBe('CONFLICT:over_receipt')
      expect(after).toMatchObject({ accepted: '0.000', status: 'approved' })
    }
  })
})
