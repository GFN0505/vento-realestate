import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { sampleJpeg } from '@/db/sample-files'
import { putForReview } from '@/modules/files/files.records'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { pressOn } from './notices.test-world'
import { tellTransferSent } from './tell'

// Security review S-L4 of B3b: two presses adding a file to one waiting notice at once, in
// committed transactions. Whichever commits first, the notice keeps exactly one file, the other
// press is told its file wasn't kept, and no second files row is left naming nothing.

const T = { timeout: 120_000 }
const AMOUNT = '2479167.00'

describe('two files for one waiting notice at once', T, () => {
  it('one is kept, either one; the other leaves no row', async () => {
    const w = await db.transaction(async (tx) => {
      const r = await receiptsWorld(tx)
      return { ...r, sale: await r.offer('A-02', r.adaeze.id) }
    })
    const { link, seen } = await pressOn(db, w.org.id, w.sale)
    const said = { amount: AMOUNT, sentOn: TODAY, bankReference: null }
    await tellTransferSent(db, link, seen, said, TODAY)
    const put = () =>
      putForReview(db, w.storage, w.org.id, {
        kind: 'jpeg',
        bytes: sampleJpeg([120, 90, 60], 16, 16),
        name: 'Bank receipt',
      })
    const objects = [await put(), await put()]
    const told = await Promise.all(
      objects.map((o) => tellTransferSent(db, link, seen, said, TODAY, o)),
    )
    const kept = told.map((t) => (t.kind === 'same' ? t.fileKept : null))
    expect([...kept].sort()).toEqual([false, true])
    const r = await db.execute<{ file_id: string | null }>(sql`select file_id
      from transfer_notices where organization_id = ${w.org.id}`)
    expect(r.rows).toHaveLength(1)
    const winner = objects[kept.indexOf(true)]?.id
    expect(r.rows[0]?.file_id).toBe(winner)
    const rows = await db.execute<{ id: string }>(sql`select id from files
      where organization_id = ${w.org.id} and purpose::text = 'transfer_proof'`)
    expect(rows.rows.map((x) => x.id)).toEqual([winner])
  })
})
