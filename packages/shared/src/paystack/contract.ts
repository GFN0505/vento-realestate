import { z } from 'zod'
import { forFeature } from '../common/errors'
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
}
