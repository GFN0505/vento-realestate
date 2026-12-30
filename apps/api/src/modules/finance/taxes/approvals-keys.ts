// The Taxes records' audit and approval keys (Finance slice 10 plan §5), apart from the services
// so reads and the remittance reversal's plug-in can name them without a cycle.

/** A WHT remittance as an audit target and, with decision 0086, an approval subject. */
export const REMITTANCE_TARGET = 'wht_remittance'

/** A WHT credit note as an audit target (emailed, its PDF opened, cancelled). */
export const CREDIT_NOTE_TARGET = 'wht_credit_note'

/** Decision 0086: a remittance is corrected only by a reversal someone else approves. */
export const REMITTANCE_REVERSE_ACTION = 'finance.wht_remittance.reverse'
