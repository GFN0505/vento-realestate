// The golden thread's history purchase orders on Victoria Gardens Phase 2 (plan §10, PR 4), oldest
// first, so they take PO-0001 to PO-0006 and PO-0007 is the one J-PRJ-03 raises. Fictional. Each
// names the BoQ item it buys against (sand isn't in the BoQ: a typed line); dates count back from
// the run day. Under ₦5,000,000 a PO is
// issued at once; the steel order (over) waits for Finance.

/** A delivery from before Vento (PR 6): days after the deliver-by date (negative: early). */
export type HistoryReceipt = {
  daysAfterDeliverBy: number
  accepted: string
  rejected?: string
  rejectReason?: 'damaged' | 'wrong_item' | 'short'
  deliveryNote: string
}

export type HistoryPo = {
  vendor: string
  /** The BoQ item bought against (as Victoria Gardens' import names it), or a typed line. */
  item: string | { phase: 'substructure'; unit: string }
  description: string
  quantity: string
  rate: string
  daysAgo: number
  paymentTerms?: string
  /** How it ended after issue: closed short, or cancelled before it went out. */
  end?: 'closed' | 'cancelled'
  reason?: string
  /** Approval steps to take when a rule applies (1: Finance; 2: Finance then Owner). */
  steps?: 1 | 2
  /** Its delivery, when one arrived (BUA's scorecard: one on time, one late). */
  received?: HistoryReceipt
}

export const HISTORY_POS: readonly HistoryPo[] = [
  {
    vendor: 'BUA Distributors Ltd',
    item: 'Cement for foundations, Block C (3)',
    description: 'Cement 42.5R, 50 kg',
    quantity: '400',
    rate: '9400',
    daysAgo: 50,
    paymentTerms: '30 days after delivery',
    received: { daysAfterDeliverBy: -2, accepted: '400', deliveryNote: 'BUA/DN/41877' },
  },
  {
    vendor: 'BUA Distributors Ltd',
    item: 'Cement for foundations, Block C (3)',
    description: 'Cement 42.5R, 50 kg',
    quantity: '450',
    rate: '9600',
    daysAgo: 36,
    paymentTerms: '30 days after delivery',
    received: {
      daysAfterDeliverBy: 3,
      accepted: '440',
      rejected: '10',
      rejectReason: 'damaged',
      deliveryNote: 'BUA/DN/42690',
    },
  },
  {
    vendor: 'BUA Distributors Ltd',
    item: 'Cement for foundations, Block C (3)',
    description: 'Cement 42.5R, 50 kg',
    quantity: '460',
    rate: '9700',
    daysAgo: 26,
    paymentTerms: '30 days after delivery',
    end: 'closed',
    reason: '10 torn bags not replaced',
  },
  {
    vendor: 'Lekki Building Supplies',
    item: { phase: 'substructure', unit: 'trip' },
    description: 'Sharp sand, 30 t trip',
    quantity: '20',
    rate: '175000',
    daysAgo: 20,
  },
  {
    vendor: 'African Steel Mills',
    item: 'Y12 rebar for footings, Block B (1)',
    description: 'Y12 high-yield rebar',
    quantity: '4',
    rate: '1250000',
    daysAgo: 15,
    paymentTerms: 'Payment before loading',
    steps: 1,
  },
  {
    vendor: 'Lagos Roofing Co.',
    item: 'Roofing sheet 0.55 mm, long span, Block A (1)',
    description: 'Long-span roofing sheet 0.55 mm',
    quantity: '300',
    rate: '7200',
    daysAgo: 10,
    end: 'cancelled',
    reason: "The supplier couldn't deliver before the rains",
  },
]
