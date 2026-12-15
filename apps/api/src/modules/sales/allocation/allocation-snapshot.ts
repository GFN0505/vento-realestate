import {
  type AllocationLetterSnapshot,
  allocationLetterSnapshot,
  allocationRef,
  Decimal,
  LETTER_SNAPSHOT_VERSION,
  type SubscriptionMoney,
  subscriptionRef,
} from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import { letterFacts } from '../letter-facts'
import type { SubscriptionRecord } from '../subscription-access'

// The allocation letter's snapshot (slice 6 plan §5, decision 0037): the shared letter facts
// (branding, company, buyer name and address, unit, project, title stage, terms) and what was paid
// when it was issued, read in the issuing transaction and frozen.

export async function allocationSnapshot(
  tx: DbOrTx,
  organizationId: string,
  sub: SubscriptionRecord,
  letter: { number: number; version: number; issuedOn: string; issuedByName: string },
  money: SubscriptionMoney,
): Promise<AllocationLetterSnapshot> {
  const facts = await letterFacts(tx, organizationId, sub)
  const snapshot: AllocationLetterSnapshot = {
    version: LETTER_SNAPSHOT_VERSION,
    number: allocationRef(letter.number),
    letterVersion: letter.version,
    subscriptionNumber: subscriptionRef(sub.number),
    issuedOn: letter.issuedOn,
    issuedByName: letter.issuedByName,
    ...facts,
    money: {
      currency: money.currency,
      contractPrice: sub.contractPrice,
      contractPriceNgn: sub.contractPriceNgn,
      fx:
        sub.fxRate && sub.fxRateSource && sub.fxRateDate
          ? { rate: sub.fxRate, source: sub.fxRateSource, date: sub.fxRateDate }
          : null,
      contractTotal: money.contractTotal,
      received: money.received,
      percentPaid: money.percentPaid,
      cleared: new Decimal(money.received).minus(money.held).toFixed(2),
      clearedPercentPaid: money.clearedPercentPaid,
      held: money.held,
      balance: money.balance,
      nextDue: money.nextDue,
      asAt: letter.issuedOn,
    },
  }
  // The renderer refuses a snapshot that doesn't read; refuse it here first.
  return allocationLetterSnapshot.parse(snapshot)
}
