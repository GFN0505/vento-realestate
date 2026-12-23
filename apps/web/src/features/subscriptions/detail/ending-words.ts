import {
  type Currency,
  Decimal,
  dueDateText,
  END_KIND_LABELS,
  END_REASON_LABELS,
  type EndKind,
  moneyText,
  type RefundQuoteView,
  type SubscriptionDetail,
  type SubscriptionEnding,
} from '@vento/shared'

/*
 * Ending a sale's words (Sales slice 7 plan §6, board CancelSubscription): the sheet, its confirm,
 * the ended chip and banner, and the waiting line. Staff words: nothing here reaches the buyer.
 */

/** The address's sheet for each kind. */
export type EndSheet = 'cancel' | 'default'

export const kindOfSheet = (sheet: EndSheet): EndKind =>
  sheet === 'cancel' ? 'cancelled' : 'defaulted'

export const END_COPY = {
  cancel: 'Cancel subscription',
  markDefaulted: 'Mark as defaulted',
  /** The sheet's way out: "Cancel" would read as the action itself. */
  keep: 'Keep sale',
  notOverdue: 'Only overdue subscriptions can be marked as defaulted.',
  quoteError: 'What ending would do couldn’t load. Check your connection and try again.',
  whyHint: 'Kept with the sale. Approvers read it; the buyer isn’t emailed.',
  effects: 'What happens',
  refund: 'Refund',
  changeDeduction: 'Change deduction',
  useTerms: 'Use the terms',
} as const

export const endTitle = (kind: EndKind) =>
  kind === 'cancelled' ? END_COPY.cancel : END_COPY.markDefaulted

const cur = (c: string) => c as Currency

/** "Tunde Bakare · Lekki Pearl C-09 · 12 months · ₦72,000,000.00". */
export function endSubtitle(
  s: Pick<SubscriptionDetail, 'buyer' | 'project' | 'unit' | 'plan' | 'contractPrice' | 'currency'>,
): string {
  const months = s.plan.months
  const term = months > 0 ? ` · ${months} ${months === 1 ? 'month' : 'months'}` : ''
  return `${s.buyer.name} · ${s.project.name} ${s.unit.number}${term} · ${moneyText(s.contractPrice, cur(s.currency))}`
}

/** "8 payments", "1 payment". */
export const paymentsText = (n: number) => `${n} ${n === 1 ? 'payment' : 'payments'}`

/** "15", "12.5": a stored percent as a person reads it. */
export const percentText = (p: string) =>
  p.includes('.') ? p.replace(/0+$/, '').replace(/\.$/, '') : p

/** The deduction line's basis: "Clause 9.2 · 15% kept", "15% kept", or "Terms: 15% · ₦6,390,000.00". */
export function deductionBasis(q: RefundQuoteView, changed: boolean): string {
  const percent = `${percentText(q.termsPercent)}%`
  if (changed) {
    const clause = q.clause ? `clause ${q.clause} · ` : ''
    return `Changed · terms: ${clause}${percent}, ${moneyText(q.termsKept, cur(q.currency))}`
  }
  return q.clause ? `Clause ${q.clause} · ${percent} kept` : `${percent} kept`
}

/** True when the project has no refund terms for this kind: 0% and no clause. */
export const noTerms = (q: RefundQuoteView) =>
  new Decimal(q.termsPercent).isZero() && q.clause === null

/** "No refund terms for Lekki Pearl. The full amount received would be refunded." */
export const noTermsLine = (projectName: string) =>
  `No refund terms for ${projectName}. The full amount received would be refunded.`

/** The header's chip on an ended sale: "Defaulted 15 Dec 2026". */
export const endedChip = (e: Pick<SubscriptionEnding, 'kind' | 'endedOn'>) =>
  `${END_KIND_LABELS[e.kind]} ${dueDateText(e.endedOn)}`

/** The banner's first line: "Defaulted 20 Nov 2026 · Missed payments". */
export const endedTitle = (e: Pick<SubscriptionEnding, 'kind' | 'endedOn' | 'reason'>) =>
  `${endedChip(e)} · ${END_REASON_LABELS[e.reason]}`

/**
 * The banner's second line: "Ended by Grace Umeh, approved by Aisha Bello, Olumide Bankole"; at
 * once (nothing received) there are no approvers.
 */
export function endedByLine(e: Pick<SubscriptionEnding, 'byName' | 'approvers'>) {
  const approved = e.approvers.length > 0 ? `, approved by ${e.approvers.join(', ')}` : ''
  return `Ended by ${e.byName}${approved}`
}

/** What waits: "Default waiting for approval by Finance". */
export const waitingWhat = (kind: EndKind) => (kind === 'cancelled' ? 'Cancellation' : 'Default')

/**
 * The confirm with nothing received (question 1): no Undo, so it says what happens and that it
 * can't be undone. "Cancel SUB-0044? B-07 becomes available and the letter of offer is marked void."
 */
export function confirmWords(
  s: Pick<SubscriptionDetail, 'number' | 'unit' | 'letters' | 'allocationLetters'>,
  kind: EndKind,
) {
  const offer = s.letters.some((l) => l.status === 'issued')
  const allocation = s.allocationLetters.some((l) => l.status === 'issued')
  const letters =
    offer && allocation
      ? ' and its letters are marked void'
      : offer
        ? ' and the letter of offer is marked void'
        : allocation
          ? ' and the allocation letter is marked void'
          : ''
  return {
    title: kind === 'cancelled' ? `Cancel ${s.number}?` : `Mark ${s.number} as defaulted?`,
    body: `${s.unit.number} becomes available${letters}. This can't be undone.`,
    confirm: endTitle(kind),
  }
}

/**
 * A blocker's next step for someone it gives no link to (Sales on held cash or a waiting request,
 * either sheet): who to ask. Nothing for blockers nobody can clear from here.
 */
export const BLOCKER_NEXT_STEP: Readonly<Partial<Record<string, string>>> = {
  cash_held: 'Ask Finance to clear or reverse it.',
  reversal_waiting: 'Ask Finance to decide it.',
  end_waiting: 'Ask Finance to decide it.',
  reschedule_waiting: 'Ask Finance to decide it.',
}
