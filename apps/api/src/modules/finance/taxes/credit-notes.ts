import type { DbOrTx } from '@/db/client'
import { whtCreditNotes } from '@/db/schema'
import { nextEntityNumbers } from '@/lib/counters'
import { creditNoteSnapshots, type RemittanceHead } from './credit-note-snapshot'
import type { Candidate } from './remit-read'

// Issuing credit notes (Finance slice 10 plan §5 step 5; decisions 0065 and 0085): in the
// remittance's transaction, one per covered payment, numbered WHT-CN-0001 per company in paid-on
// then payment order, from snapshots frozen now. Rows only: the PDF is rendered later and stored
// once (PR 2), never in this transaction. A rollback gives the numbers back.

const CHUNK = 1000

export type Issued = { count: number; first: number; last: number }

export async function issueCreditNotes(
  tx: DbOrTx,
  org: string,
  r: RemittanceHead,
  covered: readonly Candidate[],
): Promise<Issued> {
  const first = await nextEntityNumbers(tx, org, r.entityId, 'wht_credit_note', covered.length)
  const order = covered.map((c) => c.id)
  const snapshots = await creditNoteSnapshots(tx, org, r, order, first)
  const rows = covered.map((c, i) => {
    const snapshot = snapshots.get(c.id)
    if (!snapshot) throw new Error('taxes: a covered payment has no snapshot')
    return {
      organizationId: org,
      entityId: r.entityId,
      number: first + i,
      remittanceId: r.id,
      paymentId: c.id,
      vendorId: c.vendorId,
      snapshot,
    }
  })
  for (let i = 0; i < rows.length; i += CHUNK) {
    await tx.insert(whtCreditNotes).values(rows.slice(i, i + CHUNK))
  }
  return { count: rows.length, first, last: first + rows.length - 1 }
}
