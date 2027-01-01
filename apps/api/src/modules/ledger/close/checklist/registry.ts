import type { CloseCheck, CloseCheckKey, FeatureKey, MonthSpan } from '@vento/shared'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { BANK_STATEMENTS_CHECK } from './bank-statements'
import { BETWEEN_CHECK } from './between'
import { LEDGER_CHECKS } from './checks'
import { TRADE_PAYABLES_CHECK } from './payables'
import { PAYSTACK_CLEARING_CHECK } from './paystack'
import { REVALUATION_CHECK } from './revaluation'
import { GOODS_UNBILLED_CHECK } from './unbilled'
import { UNMATCHED_OPEN_CHECK } from './unmatched'
import { WHT_PAYABLE_CHECK, WHT_TO_REMIT_CHECK } from './wht'

// The close checklist's checks (decision 0076): code, registered once, in the spec's order. Each
// answers done, open or unchecked for one company and a span of months, as at the span's last
// day, from the records. A check whose feature the organization doesn't have is left out. A later
// slice adds one file and one line here; until then its item simply isn't on the list (Finance
// slice 6 plan §5, owner Q5: the eight R1 items with a built source; slice 7 adds revaluation,
// the spec's item 7, after suspense; slice 8 adds goods received over 60 days with no bill, the
// spec's item 5, after suspense, and trade payables among the control accounts, item 8; slice 10
// adds WHT ready to remit, item 6, after it, and WHT payable after trade payables; slice 13 adds
// Paystack clearing, item 3, after suspense, and Unmatched money in, item 2, between them).

/** What a check is asked about: one company and the months a lock would cover. */
export type CheckScope = {
  organizationId: string
  entityId: string
  companyName: string
  span: MonthSpan
  /** The books' start date (the last day before the books in Vento Real Estate begin). */
  startOn: string
  /** Whose list it is: a pair with a company they can't see is unchecked, never shown. */
  viewer: ServiceContext['member']
}

/** A check's answer: the item without its key (the registry adds it). */
export type CheckResult = Omit<CloseCheck, 'key'>

export type CloseCheckDef = {
  key: CloseCheckKey
  /** The feature the check's source belongs to; null for the ledger itself. */
  feature: FeatureKey | null
  /**
   * Whether the company has what the check is about; absent means always. Paystack clearing is
   * on the list only for a company with a Paystack gateway, whatever the feature (money that
   * moved is checked, 0064).
   */
  applies?(tx: DbOrTx, scope: CheckScope): Promise<boolean>
  run(tx: DbOrTx, scope: CheckScope): Promise<CheckResult>
}

/** The spec's order (finance.md "Close checklist"); the items without a built source are left out. */
export const CLOSE_CHECKS: readonly CloseCheckDef[] = [
  LEDGER_CHECKS.aml_holds,
  LEDGER_CHECKS.suspense,
  UNMATCHED_OPEN_CHECK,
  PAYSTACK_CLEARING_CHECK,
  BANK_STATEMENTS_CHECK,
  GOODS_UNBILLED_CHECK,
  WHT_TO_REMIT_CHECK,
  REVALUATION_CHECK,
  LEDGER_CHECKS.buyer_money,
  LEDGER_CHECKS.refunds_payable,
  TRADE_PAYABLES_CHECK,
  WHT_PAYABLE_CHECK,
  LEDGER_CHECKS.goods_not_billed,
  LEDGER_CHECKS.construction_cost,
  LEDGER_CHECKS.opening_equity,
  BETWEEN_CHECK,
]
