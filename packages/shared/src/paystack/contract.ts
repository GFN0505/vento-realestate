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
}
