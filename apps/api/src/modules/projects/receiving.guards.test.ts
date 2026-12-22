import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { purchaseOrders } from '@/db/schema'
import {
  type GuardName,
  isCheckViolation,
  isForeignKeyViolation,
  isGuardViolation,
} from '@/lib/errors'
import { truncateGuardedTables, withRollback } from '@/test/db'
import {
  archiveEntityRow,
  createGoodsReceipt,
  createPhotoFiles,
  createPurchaseOrder,
  createVendor,
} from '@/test/factories'
import { type ProcurementWorld, procurementWorld } from './procurement.test-world'

// The 0045 guards (plan §4, §12), each hit with raw SQL on the connection that owns the tables, so
// no service pre-check stands in the way: receipts never change except one reversal, lines and
// photos are fixed, photos are delivery-note uploads, the rate is the PO line's, the sum accepted
// stays within the order, and a receipt is written only on an open PO.

const attempt = (tx: DbOrTx, run: (inner: DbOrTx) => Promise<unknown>) =>
  tx.transaction(async (inner) => void (await run(inner))).catch((e: unknown) => e)

async function refused(tx: DbOrTx, guard: GuardName, run: (inner: DbOrTx) => Promise<unknown>) {
  expect(isGuardViolation(await attempt(tx, run), guard), guard).toBe(true)
}

/** An approved PO of 2,000 bags at ₦9,800 with 1,200 of them received. */
async function receivedWorld(tx: DbOrTx) {
  const w = await procurementWorld(tx)
  const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
  const receipt = await createGoodsReceipt(tx, w.org, po, { lines: [{ accepted: '1200' }] })
  return { w, po, receipt }
}

/** The PO in `status`, with the fields its own CHECKs ask for (as the factory leaves a closed one). */
async function setStatus(
  tx: DbOrTx,
  w: ProcurementWorld,
  poId: string,
  status: 'partially_received' | 'received' | 'closed' | 'cancelled',
) {
  const by = w.org.owner.id
  const fields =
    status === 'closed'
      ? { closedAt: new Date(), closedByUserId: by, closedReason: 'Closed in a test' }
      : status === 'cancelled'
        ? { cancelledAt: new Date(), cancelledByUserId: by, cancelledReason: 'Cancelled in a test' }
        : {}
  await tx
    .update(purchaseOrders)
    .set({ status, ...fields })
    .where(eq(purchaseOrders.id, poId))
}

let counter = 9000

/** A receipt row with no lines, written as the table owner would. */
async function insertReceipt(
  i: DbOrTx,
  w: ProcurementWorld,
  po: { id: string; entityId: string; projectId: string; vendorId: string },
  over: { vendorId?: string; entityId?: string } = {},
): Promise<string> {
  counter += 1
  const result = await i.execute<{ id: string }>(sql`
    insert into goods_receipts (organization_id, entity_id, project_id, purchase_order_id, vendor_id,
      reference, client_id, received_on, signed_for_by, recorded_by_user_id, saved_on_device_at, received_at)
    values (${w.org.id}, ${over.entityId ?? po.entityId}, ${po.projectId}, ${po.id},
      ${over.vendorId ?? po.vendorId}, ${`GRN-${counter}`}, gen_random_uuid(), '2026-12-02',
      'Site storekeeper', ${w.org.owner.id}, '2026-12-02T09:00:00Z', '2026-12-02T09:00:00Z')
    returning id`)
  return result.rows[0]?.id ?? ''
}

type LineValues = {
  accepted: string
  rejected?: string
  reason?: string | null
  note?: string | null
  rate?: string
  value?: string
}

function insertLine(
  i: DbOrTx,
  w: ProcurementWorld,
  receiptId: string,
  po: { id: string; lines: readonly { id: string; rate: string }[] },
  v: LineValues,
  lineIndex = 0,
) {
  const poLine = po.lines[lineIndex]
  const rate = v.rate ?? poLine?.rate ?? '0'
  return i.execute(sql`
    insert into goods_receipt_lines (organization_id, receipt_id, purchase_order_id,
      purchase_order_line_id, quantity_accepted, quantity_rejected, reject_reason, reject_note, rate, value)
    values (${w.org.id}, ${receiptId}, ${po.id}, ${poLine?.id}, ${v.accepted}, ${v.rejected ?? '0'},
      ${v.reason ?? null}::reject_reason, ${v.note ?? null}, ${rate},
      ${v.value ?? sql`round(${v.accepted}::numeric * ${rate}::numeric, 2)`})`)
}

describe('goods received are append-only', () => {
  it('refuses to change or delete a receipt', () =>
    withRollback(async (tx) => {
      const { receipt } = await receivedWorld(tx)
      await refused(tx, 'goods_receipts_append_only', (i) =>
        i.execute(
          sql`update goods_receipts set signed_for_by = 'Someone else' where id = ${receipt.id}`,
        ),
      )
      await refused(tx, 'goods_receipts_append_only', (i) =>
        i.execute(
          sql`update goods_receipts set received_on = '2026-12-01' where id = ${receipt.id}`,
        ),
      )
      await refused(tx, 'goods_receipts_append_only', (i) =>
        i.execute(sql`delete from goods_receipts where id = ${receipt.id}`),
      )
    }))

  it('takes the reversal once, with when, who and why together', () =>
    withRollback(async (tx) => {
      const { w, receipt } = await receivedWorld(tx)
      await tx.execute(sql`update goods_receipts set reversed_at = now(),
        reversed_by_user_id = ${w.kunle.user.id}, reversed_reason = 'Wrong delivery note'
        where id = ${receipt.id}`)
      const [row] = (
        await tx.execute<{ reversed_reason: string }>(
          sql`select reversed_reason from goods_receipts where id = ${receipt.id}`,
        )
      ).rows
      expect(row?.reversed_reason).toBe('Wrong delivery note')
      await refused(tx, 'goods_receipts_append_only', (i) =>
        i.execute(sql`update goods_receipts set reversed_reason = 'A different reason'
          where id = ${receipt.id}`),
      )
      await refused(tx, 'goods_receipts_append_only', (i) =>
        i.execute(sql`update goods_receipts set reversed_by_user_id = ${w.aisha.user.id}
          where id = ${receipt.id}`),
      )
      await refused(tx, 'goods_receipts_append_only', (i) =>
        i.execute(sql`update goods_receipts set reversed_at = null, reversed_by_user_id = null,
          reversed_reason = null where id = ${receipt.id}`),
      )
    }))

  it('refuses a reversal missing its who or its why, and a reason that is too short', () =>
    withRollback(async (tx) => {
      const { w, receipt } = await receivedWorld(tx)
      const half = await attempt(tx, (i) =>
        i.execute(sql`update goods_receipts set reversed_at = now() where id = ${receipt.id}`),
      )
      expect(isCheckViolation(half, 'goods_receipts_reversed_fields')).toBe(true)
      const short = await attempt(tx, (i) =>
        i.execute(sql`update goods_receipts set reversed_at = now(),
          reversed_by_user_id = ${w.kunle.user.id}, reversed_reason = 'no' where id = ${receipt.id}`),
      )
      expect(isCheckViolation(short, 'goods_receipts_reversed_fields')).toBe(true)
    }))

  it('refuses a reversal on a closed or cancelled PO', () =>
    withRollback(async (tx) => {
      for (const status of ['closed', 'cancelled'] as const) {
        const { w, po, receipt } = await receivedWorld(tx)
        await setStatus(tx, w, po.id, status)
        await refused(tx, 'goods_receipts_append_only', (i) =>
          i.execute(sql`update goods_receipts set reversed_at = now(),
            reversed_by_user_id = ${w.kunle.user.id}, reversed_reason = 'Wrong delivery note'
            where id = ${receipt.id}`),
        )
      }
    }))

  it('writes and reverses nothing under an archived company', () =>
    withRollback(async (tx) => {
      const { w, po, receipt } = await receivedWorld(tx)
      await archiveEntityRow(tx, w.victoria)
      await refused(tx, 'project_children_writable', (i) =>
        insertReceipt(i, w, po).then(() => null),
      )
      await refused(tx, 'project_children_writable', (i) =>
        i.execute(sql`update goods_receipts set reversed_at = now(),
          reversed_by_user_id = ${w.kunle.user.id}, reversed_reason = 'Wrong delivery note'
          where id = ${receipt.id}`),
      )
    }))
})

describe('a receipt is written only on an open PO from its own vendor and company', () => {
  it('accepts approved and partly received POs', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const approved = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      await insertReceipt(tx, w, approved)
      await tx
        .update(purchaseOrders)
        .set({ status: 'partially_received' })
        .where(eq(purchaseOrders.id, approved.id))
      await expect(insertReceipt(tx, w, approved)).resolves.toBeTruthy()
    }))

  it.each(['draft', 'closed', 'cancelled', 'received'] as const)(
    'refuses a receipt on a %s PO',
    (status) =>
      withRollback(async (tx) => {
        const w = await procurementWorld(tx)
        const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
          status: status === 'draft' ? 'draft' : 'approved',
        })
        if (status !== 'draft') {
          await setStatus(tx, w, po.id, status)
        }
        await refused(tx, 'goods_receipts_po_open', (i) => insertReceipt(i, w, po).then(() => null))
      }),
  )

  it('refuses a receipt naming another vendor or another company than its PO', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      const other = await createVendor(tx, w.org, { name: 'Lagos Roofing Co.' })
      await refused(tx, 'goods_receipts_vendor_matches', (i) =>
        insertReceipt(i, w, po, { vendorId: other.id }).then(() => null),
      )
      await refused(tx, 'goods_receipts_vendor_matches', (i) =>
        insertReceipt(i, w, po, { entityId: w.parkview.id }).then(() => null),
      )
    }))
})

describe('a receipt’s lines are what arrived', () => {
  it('refuses to change or remove a line', () =>
    withRollback(async (tx) => {
      const { receipt } = await receivedWorld(tx)
      await refused(tx, 'goods_receipt_lines_fixed', (i) =>
        i.execute(sql`update goods_receipt_lines set quantity_accepted = 1, value = 9800
          where receipt_id = ${receipt.id}`),
      )
      await refused(tx, 'goods_receipt_lines_fixed', (i) =>
        i.execute(sql`delete from goods_receipt_lines where receipt_id = ${receipt.id}`),
      )
    }))

  it('refuses a line added to a reversed receipt', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, {
        status: 'approved',
        lines: [
          { quantity: '100' },
          { quantity: '50', description: 'Sharp sand', unit: 'tonne', rate: '18000' },
        ],
      })
      const receipt = await createGoodsReceipt(tx, w.org, po, {
        lines: [{ accepted: '10' }],
        reversed: {},
      })
      await refused(tx, 'goods_receipt_lines_fixed', (i) =>
        insertLine(i, w, receipt.id, po, { accepted: '5' }, 1).then(() => null),
      )
    }))

  it('refuses a line valued at a rate other than the PO line’s', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      const receiptId = await insertReceipt(tx, w, po)
      await refused(tx, 'goods_receipt_lines_rate_matches', (i) =>
        insertLine(i, w, receiptId, po, { accepted: '10', rate: '9700.00' }).then(() => null),
      )
      await expect(insertLine(tx, w, receiptId, po, { accepted: '10' })).resolves.toBeTruthy()
    }))

  it('refuses a line of another PO under this receipt', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      const other = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      const receiptId = await insertReceipt(tx, w, po)
      const error = await attempt(tx, (i) =>
        i.execute(sql`insert into goods_receipt_lines (organization_id, receipt_id, purchase_order_id,
          purchase_order_line_id, quantity_accepted, rate, value)
          values (${w.org.id}, ${receiptId}, ${po.id}, ${other.lines[0]?.id}, 10, 9800, 98000)`),
      )
      expect(isForeignKeyViolation(error, 'goods_receipt_lines_po_line_fk')).toBe(true)
    }))

  it('keeps value equal to accepted times the rate, rounded to the kobo', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      const receiptId = await insertReceipt(tx, w, po)
      const wrong = await attempt(tx, (i) =>
        insertLine(i, w, receiptId, po, { accepted: '10', value: '98000.01' }),
      )
      expect(isCheckViolation(wrong, 'goods_receipt_lines_value')).toBe(true)
      await expect(
        insertLine(tx, w, receiptId, po, { accepted: '10.333', value: '101263.40' }),
      ).resolves.toBeTruthy()
    }))

  it('keeps quantities positive and a rejection paired with its reason', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      const receiptId = await insertReceipt(tx, w, po)
      const nothing = await attempt(tx, (i) => insertLine(i, w, receiptId, po, { accepted: '0' }))
      expect(isCheckViolation(nothing, 'goods_receipt_lines_quantities')).toBe(true)
      const noReason = await attempt(tx, (i) =>
        insertLine(i, w, receiptId, po, { accepted: '5', rejected: '2' }),
      )
      expect(isCheckViolation(noReason, 'goods_receipt_lines_reject_reason')).toBe(true)
      const noNote = await attempt(tx, (i) =>
        insertLine(i, w, receiptId, po, { accepted: '5', rejected: '2', reason: 'other' }),
      )
      expect(isCheckViolation(noNote, 'goods_receipt_lines_reject_reason')).toBe(true)
    }))
})

describe('never more accepted than ordered', () => {
  it('refuses a line that takes the total past the order, counting earlier receipts', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      await createGoodsReceipt(tx, w.org, po, { lines: [{ accepted: '1600' }] })
      const receiptId = await insertReceipt(tx, w, po)
      await refused(tx, 'goods_receipt_within_order', (i) =>
        insertLine(i, w, receiptId, po, { accepted: '400.001' }).then(() => null),
      )
      await expect(insertLine(tx, w, receiptId, po, { accepted: '400' })).resolves.toBeTruthy()
    }))

  it('does not count rejected quantities, nor receipts that were reversed', () =>
    withRollback(async (tx) => {
      const w = await procurementWorld(tx)
      const po = await createPurchaseOrder(tx, w.org, w.vg, w.bua, { status: 'approved' })
      await createGoodsReceipt(tx, w.org, po, {
        lines: [{ accepted: '1000', rejected: '1000', rejectReason: 'damaged' }],
      })
      await createGoodsReceipt(tx, w.org, po, { lines: [{ accepted: '900' }], reversed: {} })
      // 1,000 are in and 900 were taken back: 1,000 are left, however much was turned away.
      const receiptId = await insertReceipt(tx, w, po)
      await expect(insertLine(tx, w, receiptId, po, { accepted: '1000' })).resolves.toBeTruthy()
    }))
})

describe('delivery-note photos', () => {
  it('refuses to change or remove a photo', () =>
    withRollback(async (tx) => {
      const { receipt } = await receivedWorld(tx)
      await refused(tx, 'goods_receipt_photos_fixed', (i) =>
        i.execute(
          sql`update goods_receipt_photos set position = 1 where receipt_id = ${receipt.id}`,
        ),
      )
      await refused(tx, 'goods_receipt_photos_fixed', (i) =>
        i.execute(sql`delete from goods_receipt_photos where receipt_id = ${receipt.id}`),
      )
    }))

  it('refuses a photo that is not a delivery-note upload, in either file', () =>
    withRollback(async (tx) => {
      const { w, receipt } = await receivedWorld(tx)
      const site = await createPhotoFiles(tx, w.org, { uploadedBy: w.kunle.user, attached: true })
      const note = await createPhotoFiles(tx, w.org, {
        uploadedBy: w.kunle.user,
        attached: true,
        purpose: 'delivery_note',
      })
      const add = (i: DbOrTx, fileId: string, thumbFileId: string) =>
        i.execute(sql`insert into goods_receipt_photos (organization_id, receipt_id, position, file_id, thumb_file_id)
          values (${w.org.id}, ${receipt.id}, 1, ${fileId}, ${thumbFileId})`)
      await refused(tx, 'goods_receipt_photos_purpose', (i) =>
        add(i, site.fileId, site.thumbFileId),
      )
      await refused(tx, 'goods_receipt_photos_purpose', (i) =>
        add(i, note.fileId, site.thumbFileId),
      )
      await refused(tx, 'goods_receipt_photos_purpose', (i) =>
        add(i, site.fileId, note.thumbFileId),
      )
      await expect(add(tx, note.fileId, note.thumbFileId)).resolves.toBeTruthy()
    }))

  it('keeps at most ten photos, each of two different files', () =>
    withRollback(async (tx) => {
      const { w, receipt } = await receivedWorld(tx)
      const note = await createPhotoFiles(tx, w.org, {
        uploadedBy: w.kunle.user,
        attached: true,
        purpose: 'delivery_note',
      })
      const eleventh = await attempt(tx, (i) =>
        i.execute(sql`insert into goods_receipt_photos (organization_id, receipt_id, position, file_id, thumb_file_id)
          values (${w.org.id}, ${receipt.id}, 10, ${note.fileId}, ${note.thumbFileId})`),
      )
      expect(isCheckViolation(eleventh, 'goods_receipt_photos_position')).toBe(true)
      const same = await attempt(tx, (i) =>
        i.execute(sql`insert into goods_receipt_photos (organization_id, receipt_id, position, file_id, thumb_file_id)
          values (${w.org.id}, ${receipt.id}, 2, ${note.fileId}, ${note.fileId})`),
      )
      // The purpose guard sees one file, not two, before the CHECK can.
      expect(isGuardViolation(same, 'goods_receipt_photos_purpose')).toBe(true)
    }))
})

describe('goods received tables', () => {
  it('refuses TRUNCATE on all three', () =>
    withRollback(async (tx) => {
      expect(await truncateGuardedTables(tx)).toEqual(
        expect.arrayContaining(['goods_receipt_lines', 'goods_receipt_photos', 'goods_receipts']),
      )
    }))
})
