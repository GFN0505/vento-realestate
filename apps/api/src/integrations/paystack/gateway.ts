// Finance slice 11 (plan §5): what Vento Real Estate asks of one Paystack account, behind an
// interface so the HTTP transport, the deterministic fake (local, CI, e2e) and the scripted
// gateway (tests) are interchangeable. A gateway is bound to one secret key and never exposes it.
// Every call answers a result, never throws: rows retry, so a failure is data. Slice 12 adds
// `verifyTransaction` and `fetchTransaction` (PR 1), then Initialize and Requery (PR 2).
//
// Endpoints (checked against Paystack's developer docs on 30 Dec 2026, docs-v2.paystack.com,
// because paystack.com/docs refuses automated reads):
// - `GET /balance` (Transfers Control): proves the key; `{ data: [{ currency, balance }] }`.
// - `GET /dedicated_account/available_providers`: `{ data: [{ provider_slug, bank_id,
//   bank_name, id }] }`.
// - `GET /dedicated_account/:id`: documented as the account, though the sample returns a
//   customer with a nested `dedicated_account` (both shapes are read).
// - `GET /customer/:email_or_code`; `POST /customer { email, first_name, last_name, phone,
//   metadata }`.
// - `POST /dedicated_account { customer, preferred_bank }`: synchronous, returns the account.
// - `GET /dedicated_account?customer=<id>&active=true`.
// - `GET /transaction/verify/:reference` and `GET /transaction/:id` (Finance slice 12; checked on
//   docs-v2.paystack.com 30 Dec 2026): `{ data: { id, reference, status, domain, amount,
//   requested_amount, fees, currency, paid_at, channel, metadata, customer: { customer_code },
//   authorization: { receiver_bank_account_number, sender_name, narration } } }`. Amounts are
//   integer kobo; `metadata` may be an object or a JSON string (the sample shows ""). Whether
//   Verify answers for a transfer to a virtual account is *unverified*: a 404 falls back to the
//   id.
// - `POST /transaction/initialize` (Finance slice 12 PR 2; docs-v2.paystack.com 30 Dec 2026):
//   `{ email, amount (subunit, sent as digits), currency, reference ('-', '.', '=' and
//   alphanumerics only), callback_url, metadata (a stringified JSON object), channels (card, bank,
//   ussd, qr, mobile_money, bank_transfer, eft) }` → `{ data: { authorization_url, access_code,
//   reference } }`.
// - `GET /dedicated_account/requery?account_number&provider_slug&date` (date yyyy-mm-dd): `{
//   status: true, message }`, no data; once every 10 minutes per account. What Paystack finds
//   arrives as a webhook.
// - `GET /settlement?from&to&status=success&subaccount=none&perPage&page` and
//   `GET /settlement/:id/transactions?perPage&page` (Finance slice 13; docs-v2.paystack.com 31 Dec
//   2026): settlements `{ data: [{ id, domain, status, currency, total_amount, effective_amount,
//   total_fees, total_processed, deductions, settlement_date }], meta: { pageCount } }`; their
//   transactions `{ data: [{ reference, amount, requested_amount, fees, currency, … customer }],
//   meta: { pageCount } }`. Only the fields below are kept: never the customer, card or IP.
//   *Unverified*: that the amounts are kobo (the sample's `total_amount` 995 against a
//   transaction's `amount` 10000 is ambiguous), what `deductions` holds, `subaccount=none` for
//   the main account, the largest `perPage`, the `settlement_date` timezone, and whether
//   virtual-account transfers appear with the reference Verify knows.

/**
 * Why a call failed, as the rows and the connection read it (plan §2 rules 3, 12):
 * - `rejected`: 401, the key is refused.
 * - `not_found`: 404 (a different Paystack account, in the same-account check).
 * - `limited`: 429; `retryAfter` in seconds when Paystack sent `Retry-After`.
 * - `refused`: any other 4xx, with Paystack's words (cut to 200 characters, never logged).
 * - `unavailable`: 5xx, a timeout, a network error or a body we can't read.
 */
export type GatewayFailureKind = 'rejected' | 'not_found' | 'limited' | 'refused' | 'unavailable'

export type GatewayFailure = {
  ok: false
  kind: GatewayFailureKind
  /** The HTTP status; 0 for a timeout or network error. */
  status: number
  message: string
  retryAfter?: number
}

export type GatewayResult<T> = { ok: true; data: T } | GatewayFailure

/** A bank Paystack can open dedicated virtual accounts at (`test-bank` in test mode). */
export type DvaProvider = { slug: string; bankName: string; bankId: string }

export type PaystackCustomer = { id: string; code: string; email: string }

export type DedicatedAccount = {
  /** Paystack's id for the account (an integer, kept as text). */
  id: string
  accountNumber: string
  accountName: string
  bankName: string
  bankSlug: string
  active: boolean
  customerCode: string | null
}

/** What `POST /customer` is sent (plan §2 rule 10): never a BVN, ID number or address. */
export type NewCustomer = {
  email: string
  firstName: string
  lastName: string
  /** `+` and the international digits. */
  phone: string
  metadata: { vento_contact: string }
}

/**
 * What Paystack confirms about one transaction (Finance slice 12 plan §5). Amounts stay integer
 * kobo as digits; `fromKobo` turns them into naira with the decimal library. Only the fields
 * Vento Real Estate matches on are kept.
 */
export type VerifiedTransaction = {
  /** Paystack's id (an unsigned 64-bit integer, kept as text). */
  id: string
  reference: string
  /** `success`, `failed`, `abandoned` (named by Paystack), or another word it sends. */
  status: string
  domain: 'test' | 'live'
  /** What Paystack took from the buyer (its `amount`), with any passed-on charge. */
  amountKobo: string
  /**
   * Paystack's `requested_amount`: what the payment asked for before a passed-on charge (owner
   * Q1); null when absent. Credited only when 0 < it < `amountKobo`, but always stored.
   */
  requestedAmountKobo: string | null
  feesKobo: string | null
  currency: string
  /** ISO instant; null when Paystack sent none (a payment that never completed). */
  paidAt: string | null
  channel: string
  customerCode: string | null
  receiverAccountNumber: string | null
  /** The transfer's sender and narration, for Unmatched money in (never logged). */
  senderName: string | null
  narration: string | null
  metadata: Record<string, unknown> | null
}

/** What Initialize is sent for one checkout (plan §2 rule 13). */
export type InitializeInput = {
  email: string
  /** Integer kobo as digits (`toKobo`). */
  amountKobo: string
  currency: 'NGN'
  /** `vnt-<checkout id>`: ours, never Paystack's. */
  reference: string
  callbackUrl: string
  metadata: { vento_checkout: string; vento_subscription: string }
  channels: readonly string[]
}

export type Initialized = { authorizationUrl: string; reference: string }

export type RequeryInput = { accountNumber: string; providerSlug: string; date: string }

/** A page of a Paystack list: its items and how many pages there are (`meta.pageCount`). */
/**
 * One page of a Paystack list. `pageCount` from Paystack's `meta`, or null when it sent none (a
 * full page is then read as "there may be more"). `skipped`: items on the page that didn't parse,
 * left out (and logged by Paystack's id only) so one odd record never stops the rest.
 */
export type GatewayPage<T> = { items: T[]; pageCount: number | null; skipped: number }

/** One Paystack settlement (Finance slice 13 plan §5). Amounts integer kobo as digits. */
export type PaystackSettlement = {
  /** Paystack's id (an integer, kept as text). */
  id: string
  /** `success`, `processing`, `pending`, `failed`, or another word it sends. */
  status: string
  currency: string
  totalProcessedKobo: string
  totalFeesKobo: string
  totalAmountKobo: string
  effectiveAmountKobo: string
  /** Null when Paystack sent none (its sample's `deductions: null`). */
  deductionsKobo: string | null
  /** ISO instant (`2022-11-09T00:00:00.000Z`); its Lagos day is the settlement's date. */
  settlementDate: string
  domain: 'test' | 'live'
}

/** One payment inside a settlement: the reference and amounts only (NDPA: no customer). */
export type SettlementTransaction = {
  reference: string
  /** What Paystack took. */
  amountKobo: string
  requestedAmountKobo: string | null
  feesKobo: string | null
  currency: string
}

export type ListSettlementsInput = {
  /** Lagos days, `yyyy-mm-dd`, inclusive. */
  from: string
  to: string
  page: number
  perPage: number
}

export type PageInput = { page: number; perPage: number }

export interface PaystackGateway {
  /** `GET /balance`: whether Paystack accepts the key. Nothing about the balance is kept. */
  checkKey(): Promise<GatewayResult<{ currencies: string[] }>>
  /** `GET /dedicated_account/available_providers`. */
  providers(): Promise<GatewayResult<DvaProvider[]>>
  fetchDedicatedAccount(id: string): Promise<GatewayResult<DedicatedAccount>>
  fetchCustomer(code: string): Promise<GatewayResult<PaystackCustomer>>
  createCustomer(input: NewCustomer): Promise<GatewayResult<PaystackCustomer>>
  createDedicatedAccount(input: {
    customer: string
    preferredBank: string
  }): Promise<GatewayResult<DedicatedAccount>>
  /** The customer's active accounts, to adopt one after a timeout (plan §2 rule 11). */
  listDedicatedAccounts(input: { customer: string }): Promise<GatewayResult<DedicatedAccount[]>>
  /** `GET /transaction/verify/:reference`. */
  verifyTransaction(reference: string): Promise<GatewayResult<VerifiedTransaction>>
  /** `GET /transaction/:id`: when Verify doesn't know a virtual-account transfer's reference. */
  fetchTransaction(id: string): Promise<GatewayResult<VerifiedTransaction>>
  /** `POST /transaction/initialize`: the checkout page the buyer is sent to. */
  initializeTransaction(input: InitializeInput): Promise<GatewayResult<Initialized>>
  /** `GET /dedicated_account/requery`: Paystack looks again for a transfer it missed. */
  requeryDedicatedAccount(input: RequeryInput): Promise<GatewayResult<{ queued: true }>>
  /** `GET /settlement`: the account's own successful settlements in a window (slice 13). */
  listSettlements(
    input: ListSettlementsInput,
  ): Promise<GatewayResult<GatewayPage<PaystackSettlement>>>
  /** `GET /settlement/:id/transactions`: one page of a settlement's payments. */
  listSettlementTransactions(
    id: string,
    input: PageInput,
  ): Promise<GatewayResult<GatewayPage<SettlementTransaction>>>
}

/** Makes a gateway for one secret key. The app's deps carry one (`createPaystack(env)`). */
/**
 * Whose connection a key belongs to. Paystack itself ignores it; the fake keeps each
 * organization's state apart with it, so parallel e2e worlds using the same test key never see
 * each other's customers, while a rotated key in the same organization keeps its account.
 */
export type BindScope = { organizationId: string }

export type PaystackTransport = {
  kind: 'http' | 'fake' | 'scripted'
  bind(secretKey: string, scope?: BindScope): PaystackGateway
}

/** Paystack's words as stored and shown: 200 characters at most (plan §5). */
export const MESSAGE_MAX = 200

export function cutMessage(message: string): string {
  return message.length > MESSAGE_MAX ? message.slice(0, MESSAGE_MAX) : message
}
