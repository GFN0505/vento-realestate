import type { DbOrTx } from '@/db/client'
import { TODAY } from '@/modules/sales/sales.test-world'
import type { TestUser } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { BEFORE, booksWorld, S } from '../openings/books-start.test-world'

// The ledger views' world (Finance slice 4 plan §9 "Journals and entry"): Victoria Gardens Dev.
// Ltd's books started through the real path (opening balances sent by Tunde, approved by the
// owner, the catch-up run), then live postings by Tunde. Its journal:
//   JE-0001  S      Opening balances (Dr Wema ₦150m; Cr 2200 ₦1m worked out; Cr 3200 the rest)
//   JE-0002  TODAY  Receipt on A-03, ₦2,000,000 (recorded before the start, posted by the catch-up)
//   JE-0003  TODAY  Receipt on C-01, £12,600 at ₦1,960 (live, Tunde)
//   JE-0004  TODAY  Reversal of JE-0002 (mirror, Tunde, approved by Aisha)
//   JE-0005  TODAY  Reversal of A-02's receipt dated BEFORE: covered, posted fresh
// Parkview Homes Ltd's books haven't started.

export async function reverseReceipt(
  w: { client: (u: TestUser) => ReturnType<typeof clientAs>; tunde: { user: TestUser } },
  approver: TestUser,
  receiptId: string,
) {
  const out = await w.client(w.tunde.user).client.finance.receipts.reverse({
    id: receiptId,
    reason: 'wrong_subscription',
    note: 'Wrong buyer',
  })
  if (out.status !== 'pending') throw new Error('expected pending')
  await w
    .client(approver)
    .client.approvals.decide({ requestId: out.requestId, decision: 'approve' })
}

export async function viewsWorld(tx: DbOrTx) {
  const w = await booksWorld(tx)
  await w.reverseRule()
  const covered = await w.paidOn('A-02', '1000000.00', BEFORE)
  const caught = await w.paidOn('A-03', '2000000.00', TODAY)
  await w.startVictoria()
  const pound = await w.offer('C-01', w.chidi.id, {
    listPrice: '98000000.00',
    fx: { rate: '1960.000000' },
  })
  const gbp = await w.record(w.tunde.user, pound, '12600.00', w.gbp('1960.000000'))
  await reverseReceipt(w, w.aisha.user, caught.receiptId)
  await reverseReceipt(w, w.aisha.user, covered.receiptId)
  const viewer = (user: TestUser) => clientAs(tx, user).client.accounting.journals
  return { ...w, covered, caught, gbp: { sub: pound, receiptId: gbp.receipt.id }, viewer, S }
}
export type ViewsWorld = Awaited<ReturnType<typeof viewsWorld>>

/**
 * The light world for the walks (isolation, permissions): the ledger world's Victoria Gardens
 * with one balanced entry written straight to the tables, and Parkview not started.
 */
export async function journalWalkWorld(tx: DbOrTx) {
  const { ledgerWorld, writeEntry, dr, cr } = await import('../ledger.test-world')
  const w = await ledgerWorld(tx)
  const entry = await writeEntry(tx, w.org, {
    entityId: w.victoria.id,
    lines: [dr(await w.accountId('1240'), '100.00'), cr(await w.accountId('3200'), '100.00')],
  })
  return { ...w, entryId: entry.id }
}

/**
 * PR 2's raw world (balances, the trial balance, the property tests): the ledger world's
 * Victoria Gardens (started 30 Nov 2026, Wema ··6789 as 1100-01) with a Wema GBP account as
 * 1150-01, entries written straight to the tables with the commit guards run on each.
 */
export async function rawViewsWorld(tx: DbOrTx) {
  const { ledgerWorld, bankAccount } = await import('../ledger.test-world')
  const { addBankChildren } = await import('../bank-children')
  const w = await ledgerWorld(tx)
  const gbp = await bankAccount(tx, w.org, w.victoria.id, {
    number: '0222333444',
    currency: 'GBP',
  })
  await addBankChildren(tx, { organizationId: w.org.id, userId: null, name: 'Vento Real Estate' })
  return {
    ...w,
    gbp,
    wemaChild: await w.accountId('1100-01'),
    gbpChild: await w.accountId('1150-01'),
  }
}
export type RawViewsWorld = Awaited<ReturnType<typeof rawViewsWorld>>
