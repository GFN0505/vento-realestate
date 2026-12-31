import { z } from 'zod'
import { forFeature } from '../common/errors'
import {
  payLinkInput,
  payLinkOutput,
  requeryInput,
  requeryOutput,
  retryEventsInput,
  retryEventsOutput,
  unmatchedInput,
  unmatchedItem,
  unmatchedItemInput,
  unmatchedList,
  unmatchedRow,
} from './money-schema'
import {
  changeSettlementInput,
  disconnectPaystackInput,
  disconnectPaystackOutput,
  paystackCompanies,
  paystackCompaniesInput,
  paystackPendingInput,
  paystackRequestInput,
  paystackRequestOutput,
  preparePaystackInput,
  preparePaystackOutput,
  retryVirtualAccountsInput,
  retryVirtualAccountsOutput,
  saleAccount,
  saleAccountInput,
  virtualAccountList,
  virtualAccountsInput,
} from './paystack-schema'
import {
  explainSettlementInput,
  matchPreview,
  matchPreviewInput,
  readSettlementsInput,
  readSettlementsOutput,
  resolveUnmatchedInput,
  resolveUnmatchedOutput,
  settlementList,
  settlementRow,
  settlementsInput,
  unmatchedNoteInput,
} from './settlement-schema'

// Finance slice 11 (plan §4, §6). Complete in PR 1 so the web builds against it; the root contract
// mounts it from PR 2 (`paystack.*`). NOT_FOUND for another
// organization's or an out-of-scope company's ids, FORBIDDEN with the "Only … can" words.

const paystack = forFeature('finance.paystack')

export const paystackContract = {
  /** finance.view. One card per company in the member's scope, by name. */
  companies: paystack.input(paystackCompaniesInput).output(paystackCompanies),
  /**
   * finance.edit, 10 a minute per member. Tests the key with Paystack, then seals it onto a
   * pending row. BAD_REQUEST `key_format`, `live_keys_off`; CONFLICT `key_rejected`,
   * `key_in_use`, `already_pending`, `account_unavailable`; SERVICE_UNAVAILABLE.
   */
  prepare: paystack.input(preparePaystackInput).output(preparePaystackOutput),
  /** finance.edit. Sends the pending connection for approval (`finance.paystack.connect`). */
  request: paystack.input(paystackRequestInput).output(paystackRequestOutput),
  /** finance.edit. Discards an unsent pending connection (its key is wiped). */
  discard: paystack.input(paystackPendingInput).output(z.void()),
  /** finance.edit. Through the same approval; CONFLICT `not_live`, `stale`. */
  changeSettlement: paystack.input(changeSettlementInput).output(paystackRequestOutput),
  /** finance.edit, no approval (spec). CONFLICT `not_live`, `stale`. */
  disconnect: paystack.input(disconnectPaystackInput).output(disconnectPaystackOutput),
  /** finance.view. The company's buyers' accounts, 25 a page. */
  virtualAccounts: paystack.input(virtualAccountsInput).output(virtualAccountList),
  /** finance.edit. Failed rows back to pending; CONFLICT `nothing_to_retry`. */
  retryVirtualAccounts: paystack
    .input(retryVirtualAccountsInput)
    .output(retryVirtualAccountsOutput),
  /** sales.view. The buyer's own account for the sale page, or null. */
  saleAccount: paystack.input(saleAccountInput).output(saleAccount),
  // Finance slice 12 (plan §4, §6; decisions 0089, 0090). The whole slice's procedures; PR 1
  // serves the first two and `retryEvents`, PR 2 `payLink` and `requery`.
  /** finance.view. Unmatched money in, oldest first, in the member's companies. */
  unmatched: paystack.input(unmatchedInput).output(unmatchedList),
  /** finance.view. One row with its facts and what to do. */
  unmatchedItem: paystack.input(unmatchedItemInput).output(unmatchedItem),
  /** sales.view. The sale's card payment link, or why it has none. */
  payLink: paystack.input(payLinkInput).output(payLinkOutput),
  /**
   * finance.create, 6 a minute per member. Check for a missed transfer: the buyer's stored events
   * first, then Paystack's Requery (once every 10 minutes). CONFLICT `no_virtual_account`,
   * `requery_too_soon`, `not_connected`; BAD_REQUEST `date_in_future`, `date_before_sale`;
   * SERVICE_UNAVAILABLE.
   */
  requery: paystack.input(requeryInput).output(requeryOutput),
  /** finance.create. The card's Try again: payments Paystack couldn't confirm. CONFLICT `nothing_to_retry`. */
  retryEvents: paystack.input(retryEventsInput).output(retryEventsOutput),
  // Finance slice 13 (plan §4, §6; decisions 0092, 0093). The whole slice's procedures; PR 1
  // serves the first three, PR 2 the four that resolve Unmatched money in.
  /** finance.view. The company's Paystack settlements, newest first, 25 a page. */
  settlements: paystack.input(settlementsInput).output(settlementList),
  /**
   * finance.create. A note on a flagged settlement, once; it clears the card's flag only.
   * CONFLICT `nothing_to_explain`, `already_explained`.
   */
  explainSettlement: paystack.input(explainSettlementInput).output(settlementRow),
  /**
   * finance.create. Reads the company's settlements from Paystack after the response, once every
   * 10 minutes. CONFLICT `not_connected`; TOO_MANY_REQUESTS.
   */
  readSettlements: paystack.input(readSettlementsInput).output(readSettlementsOutput),
  /**
   * finance.create. What **Match and issue receipt** would do on the sale. CONFLICT
   * `unmatched_not_open`, `currency_not_ngn`, `subscription_closed`, `wrong_currency`.
   */
  matchPreview: paystack.input(matchPreviewInput).output(matchPreview),
  /**
   * finance.create, no approval (spec). Issues the receipt from the row (decision 0093). CONFLICT
   * `unmatched_not_open`, `currency_not_ngn`, `subscription_closed`, `wrong_currency`,
   * `allocation_changed`. Sent again by the person who matched it, to the same sale with the same
   * allocation, it answers the receipt it issued (a retry never makes a second one).
   */
  resolveUnmatched: paystack.input(resolveUnmatchedInput).output(resolveUnmatchedOutput),
  /** finance.create. **Leave for later**: a note on an open row. CONFLICT `unmatched_not_open`. */
  leaveUnmatched: paystack.input(unmatchedNoteInput).output(unmatchedRow),
  /**
   * finance.create. **Close · refunded in Paystack**, foreign money only. CONFLICT
   * `unmatched_not_open`, `close_naira`.
   */
  closeUnmatched: paystack.input(unmatchedNoteInput).output(unmatchedRow),
}
