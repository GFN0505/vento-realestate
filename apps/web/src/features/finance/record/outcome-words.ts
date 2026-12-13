import { Decimal, moneyText, type ReceiptDraft, type RecordReceiptOutput } from '@vento/shared'
import { previewOf, type RecordValues } from './record-values'

/*
 * What recording did to the sale, from the server's answer (never guessed): it went active, it's
 * fully paid, the deposit is in but KYC isn't verified yet, and any credit kept beyond the rows.
 */

/** Whether this receipt finished paying the deposit of an offered sale (from the preview). */
function paidDeposit(d: ReceiptDraft, v: RecordValues): boolean {
  if (d.subscription.status !== 'offered' || d.money.depositPaid) return false
  const deposit = d.rows.find((r) => r.kind === 'deposit')
  const line = previewOf(d, v)?.lines.find((l) => l.scheduleRowId === deposit?.id)
  return line !== undefined && new Decimal(line.leftAfter).isZero()
}

export function outcomeLines(d: ReceiptDraft, v: RecordValues, out: RecordReceiptOutput): string[] {
  const lines: string[] = []
  const was = d.subscription.status
  if (was === 'offered' && out.subscriptionStatus === 'active') {
    lines.push(`${d.subscription.number} is now active.`)
  } else if (out.subscriptionStatus === 'completed' && was !== 'completed') {
    lines.push(`${d.subscription.number} is fully paid.`)
  } else if (out.subscriptionStatus === 'offered' && paidDeposit(d, v)) {
    lines.push('Deposit received. Waiting for KYC verification.')
  }
  if (new Decimal(out.credit).gt(0)) {
    lines.push(`Credit ${moneyText(out.credit, out.receipt.currency)} kept.`)
  }
  return lines
}
