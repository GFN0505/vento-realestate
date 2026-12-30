import {
  type BillPayment,
  creditNoteRef,
  Decimal,
  type NigerianState,
  periodOf,
  whtAuthorityLabel,
  whtRemittedMessage,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { dueReader } from '@/platform/wht-due'
import { remittanceLive } from './scope'

// A payment's live remittance (Finance slice 10 plan §5 "Bill payments"; decision 0085): the
// remittance item that covers it, with the remittance and the credit note. A payment on one is
// never reversed; `bills.reversePayment` and the reversal's execute ask here, and 0115's
// `bill_payment_reversals_unremitted` backs both. Only a remittance with no reversal row counts
// (0086): once it is reversed, the payment may be reversed too.

export type PaymentRemittance = NonNullable<BillPayment['remittance']> & { wht: string }

type Row = {
  payment_id: string
  remittance_id: string
  paid_on: string
  reference: string
  authority: 'nrs' | 'state'
  authority_state: NigerianState | null
  wht: string
  note_id: string | null
  note_number: number | null
}

/** The live remittances of these payments, by payment id. */
export async function remittancesOf(
  tx: DbOrTx,
  organizationId: string,
  paymentIds: readonly string[],
): Promise<Map<string, PaymentRemittance>> {
  if (paymentIds.length === 0) return new Map()
  const ids = sql.join(
    paymentIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  const result = await tx.execute<Row>(sql`
    select i.payment_id, r.id as remittance_id, r.paid_on::text, r.reference,
      r.authority::text as authority, r.authority_state, i.amount::text as wht,
      n.id as note_id, n.number as note_number
    from wht_remittance_items i
    join wht_remittances r on r.organization_id = i.organization_id and r.id = i.remittance_id
    left join wht_credit_notes n on n.organization_id = i.organization_id
      and n.remittance_id = i.remittance_id and n.payment_id = i.payment_id
    where i.organization_id = ${organizationId} and i.payment_id in (${ids})
      and ${remittanceLive('r')}`)
  return new Map(
    result.rows.map((r) => [
      r.payment_id,
      {
        id: r.remittance_id,
        paidOn: r.paid_on,
        reference: r.reference,
        authorityLabel: whtAuthorityLabel(r.authority, r.authority_state),
        creditNote:
          r.note_id && r.note_number !== null
            ? { id: r.note_id, number: creditNoteRef(Number(r.note_number)) }
            : null,
        wht: r.wht,
      },
    ]),
  )
}

/** Decision 0085's words for a remitted payment, or null when its WHT isn't remitted. */
export async function remittedRefusal(
  tx: DbOrTx,
  organizationId: string,
  paymentId: string,
): Promise<string | null> {
  const r = (await remittancesOf(tx, organizationId, [paymentId])).get(paymentId)
  if (!r) return null
  return whtRemittedMessage({
    wht: r.wht,
    authorityLabel: r.authorityLabel,
    remittedOn: r.paidOn,
    reference: r.reference,
    creditNote: r.creditNote?.number ?? null,
  })
}

/**
 * A bill's payments with their remittance and, with Taxes on, the due date of WHT still to remit
 * (plan §5 "Bill payments"). The remittance shows without the flag too: it is why the payment
 * can't be reversed, and that refusal holds whatever the flag (0085).
 */
export async function withTaxFacts(
  tx: DbOrTx,
  organizationId: string,
  payments: BillPayment[],
  o: { taxes: boolean },
): Promise<BillPayment[]> {
  const remitted = await remittancesOf(
    tx,
    organizationId,
    payments.map((p) => p.id),
  )
  const due = dueReader(tx)
  const out: BillPayment[] = []
  for (const p of payments) {
    const r = remitted.get(p.id)
    const authority = p.whtLines.find((l) => l.authority && new Decimal(l.amount).gt(0))?.authority
    const toRemit = o.taxes && !r && p.reversal?.state !== 'reversed' && authority
    const dueOn = toRemit ? (await due(authority.kind, periodOf(p.paidOn))).dueOn : null
    out.push({
      ...p,
      remittance: r
        ? {
            id: r.id,
            paidOn: r.paidOn,
            reference: r.reference,
            authorityLabel: r.authorityLabel,
            creditNote: r.creditNote,
          }
        : null,
      dueOn,
    })
  }
  return out
}
