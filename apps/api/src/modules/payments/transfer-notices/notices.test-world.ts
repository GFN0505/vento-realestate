import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { linkFactsBySales, payLinkOf } from '@/modules/finance/paystack/money/pay-links'
import { shownBankAccounts } from '@/modules/payments/payment-instructions'
import { keepShownAccounts } from '@/modules/payments/shown-accounts'
import { TODAY } from '@/modules/sales/sales.test-world'
import { tellTransferSent } from './tell'

// Transfer notices in tests: a buyer's "I've sent it" on `saleId`, made as the payment page makes
// it (the sale's link, the bank details shown, then the notice), without the HTTP route.

/** The link and the shown bank details a press on `saleId` would carry. */
export async function pressOn(tx: DbOrTx, organizationId: string, saleId: string) {
  if (!(await payLinkOf(tx, organizationId, saleId))) throw new Error('no pay link')
  const [f] = await linkFactsBySales(tx, organizationId, [saleId])
  if (!f?.linkId) throw new Error('no link facts')
  const banks = await shownBankAccounts(tx, organizationId, f)
  const shown = await keepShownAccounts(tx, { ...f, linkId: f.linkId }, f.currency, banks)
  if (!shown) throw new Error('no bank details to show')
  return {
    link: { ...f, linkId: f.linkId },
    seen: { shownAccountsId: shown.id, shownChanged: false, sentFrom: null },
  }
}

export async function noticeOn(
  tx: DbOrTx,
  organizationId: string,
  saleId: string,
  amount: string,
  o: { sentOn?: string; reference?: string | null } = {},
) {
  const { link, seen } = await pressOn(tx, organizationId, saleId)
  const told = await tellTransferSent(
    tx,
    link,
    seen,
    { amount, sentOn: o.sentOn ?? TODAY, bankReference: o.reference ?? null },
    TODAY,
  )
  if (told.kind === 'too_many' || told.kind === 'too_often') throw new Error('too many notices')
  return told.noticeId
}

export type NoticeState = {
  status: string
  receipt_id: string | null
  reason: string | null
  closed_by_user_id: string | null
}

export async function noticeState(tx: DbOrTx, id: string): Promise<NoticeState | undefined> {
  const r = await tx.execute<NoticeState>(sql`select status::text as status, receipt_id, reason,
      closed_by_user_id from transfer_notices where id = ${id}`)
  return r.rows[0]
}
