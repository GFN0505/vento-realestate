import { z } from 'zod'
import { approvalReason } from '../approvals/outcome'
import { id, paginated, paginationInput } from '../common/schemas'
import { paystackPayments } from './money-schema'
import { paystackPause } from './switches'

// Finance slice 11 (plan §4; decisions 0061, 0087, 0088): connecting each company's Paystack
// account and the buyers' virtual accounts. A secret key goes in once, to `prepare`, and never
// comes back: every output carries the mode and the last 4 characters only.

export const PAYSTACK_MODES = ['test', 'live'] as const
export const paystackMode = z.enum(PAYSTACK_MODES)
export type PaystackMode = z.infer<typeof paystackMode>

export const CONNECTION_STATUSES = [
  'pending',
  'live',
  'replaced',
  'disconnected',
  'cancelled',
] as const
export const connectionStatus = z.enum(CONNECTION_STATUSES)
export type ConnectionStatus = z.infer<typeof connectionStatus>

/** Why the runner stopped for a company (plan §2 rule 12); cleared by a new test or Try again. */
export const PAYSTACK_FLAGS = ['key_rejected', 'refusing'] as const
export const paystackFlag = z.enum(PAYSTACK_FLAGS)
export type PaystackFlag = z.infer<typeof paystackFlag>

export const VIRTUAL_ACCOUNT_STATUSES = ['pending', 'active', 'failed', 'retired'] as const
export const virtualAccountStatus = z.enum(VIRTUAL_ACCOUNT_STATUSES)
export type VirtualAccountStatus = z.infer<typeof virtualAccountStatus>

/** Why a buyer has no virtual account yet (plan §2 rules 10–12). */
export const VIRTUAL_ACCOUNT_FAILURES = [
  'missing_email',
  'missing_phone',
  'name_incomplete',
  'shared_customer',
  'provider_refused',
  'provider_error',
  /**
   * Paystack's limit of virtual accounts per business is reached (1,000 by default, plan §12):
   * named apart from other refusals so the panel can say to ask Paystack support.
   */
  'account_limit',
] as const
export const virtualAccountFailure = z.enum(VIRTUAL_ACCOUNT_FAILURES)
export type VirtualAccountFailure = z.infer<typeof virtualAccountFailure>

export const SECRET_KEY_MESSAGE =
  'Paste the secret key from Paystack. It starts with sk_live_ or sk_test_.'

/**
 * A Paystack secret key: `sk_test_` or `sk_live_` and letters and digits, 100 characters at most.
 * Paystack publishes no length (unverified, plan §2 rule 2); keys seen are 40 after the prefix.
 */
export const SECRET_KEY_PATTERN = /^sk_(test|live)_[A-Za-z0-9]{8,92}$/

export const secretKeyInput = z
  .string()
  .trim()
  .regex(SECRET_KEY_PATTERN, { message: SECRET_KEY_MESSAGE })

/** The mode a key's prefix says; null for anything that isn't a secret key. */
export function modeOfKey(key: string): PaystackMode | null {
  const m = /^sk_(test|live)_/.exec(key.trim())
  return m ? (m[1] as PaystackMode) : null
}

/** "a91c": all a screen, approval or audit row ever shows of a key. */
export function keyLast4(key: string): string {
  return key.trim().slice(-4)
}

const option = z.object({ id, label: z.string() })

const virtualAccountCounts = z.object({
  active: z.number().int().min(0),
  pending: z.number().int().min(0),
  failed: z.number().int().min(0),
  /** Buyers with open naira sales in the company (plan §2 rule 9). */
  needed: z.number().int().min(0),
})

const dvaAvailability = z.object({
  status: z.enum(['available', 'unavailable']),
  bankName: z.string().nullable(),
  /** Paystack's words when it hasn't turned virtual accounts on for the business. */
  message: z.string().nullable(),
})

const connectionCard = z.object({
  id,
  status: connectionStatus,
  mode: paystackMode,
  keyLast4: z.string(),
  settlesTo: option,
  /** `${WEB_ORIGIN}/api/webhooks/paystack/<account_ref>`: the same across key changes (0087). */
  webhookUrl: z.string(),
  /** False on a local address: "Paystack can't reach a local address." */
  webhookReachable: z.boolean(),
  connectedAt: z.iso.datetime().nullable(),
  connectedBy: z.string().nullable(),
  lastEventAt: z.iso.datetime().nullable(),
  flag: z.object({ kind: paystackFlag, message: z.string(), at: z.iso.datetime() }).nullable(),
  dva: dvaAvailability,
  virtualAccounts: virtualAccountCounts,
  /** Finance slice 12: the last Paystack receipt and the payments that couldn't be checked. */
  payments: paystackPayments,
  /** A live connection's settlement change waiting for approval: the new account and who decides. */
  settlementRequest: z.object({ id, settlesTo: option, waitingFor: z.string() }).nullable(),
  /** Disconnected: when and by whom. */
  endedAt: z.iso.datetime().nullable(),
  endedBy: z.string().nullable(),
  version: z.number().int().min(1),
})

const pendingCard = z.object({
  id,
  mode: paystackMode,
  keyLast4: z.string(),
  settlesTo: option,
  /** Null on a first connection; false means buyers' accounts will be replaced (0087). */
  sameAccount: z.boolean().nullable(),
  buyersExpected: z.number().int().min(0),
  /** Sent for approval: who it waits for. Null while the sheet still holds it. */
  request: z.object({ id, waitingFor: z.string() }).nullable(),
  preparedAt: z.iso.datetime(),
  webhookUrl: z.string(),
})

/** One company's Paystack card on Settings → Integrations. */
export const paystackCompanyCard = z.object({
  entity: z.object({ id, name: z.string() }),
  /** Finance edit within the company: Connect, Change keys, Disconnect. */
  canConnect: z.boolean(),
  connection: connectionCard.nullable(),
  pending: pendingCard.nullable(),
  /** The company's live NGN bank accounts (never a gateway). */
  settlementOptions: z.array(option),
  /** Vento Real Estate has paused Paystack for this company (B6), or null. */
  paused: paystackPause.nullable(),
})
export type PaystackCompanyCard = z.infer<typeof paystackCompanyCard>

export const paystackCompaniesInput = paginationInput.extend({
  pageSize: z.coerce.number().int().min(1).max(50).default(25),
  entityId: id.optional(),
})
export const paystackCompanies = paginated(paystackCompanyCard)

export const preparePaystackInput = z.strictObject({
  entityId: id,
  secretKey: secretKeyInput,
  settlementAccountId: id,
})

export const preparePaystackOutput = z.object({
  pendingId: id,
  mode: paystackMode,
  keyLast4: z.string(),
  dva: dvaAvailability,
  sameAccount: z.boolean().nullable(),
  buyersExpected: z.number().int().min(0),
  /** Above Paystack's documented default of 1,000 virtual accounts per business. */
  overLimit: z.boolean(),
})
export type PreparePaystackOutput = z.infer<typeof preparePaystackOutput>

export const paystackPendingInput = z.strictObject({ pendingId: id })

/** Send for approval: the maker's **Why?** is asked for only when a rule applies (engine). */
export const paystackRequestInput = z.strictObject({
  pendingId: id,
  reason: approvalReason.optional(),
  /**
   * The asker confirms the processor notice. Required only when it connects at once (a sole
   * owner, whose request has nobody else to approve it); an approver confirms it otherwise.
   */
  processorNoticeConfirmed: z.literal(true).optional(),
})

/** Sent for approval (`waiting`), or run at once where the approval engine lets it (`connected`). */
export const paystackRequestOutput = z.discriminatedUnion('status', [
  z.object({ status: z.literal('waiting'), requestId: id }),
  z.object({ status: z.literal('connected'), notice: z.string() }),
])
export type PaystackRequestOutput = z.infer<typeof paystackRequestOutput>

export const changeSettlementInput = z.strictObject({
  connectionId: id,
  settlementAccountId: id,
  version: z.number().int().min(1),
  reason: approvalReason.optional(),
})

export const disconnectPaystackInput = z.strictObject({
  connectionId: id,
  version: z.number().int().min(1),
})
export const disconnectPaystackOutput = z.object({ notice: z.string() })

export const virtualAccountsInput = paginationInput.extend({
  entityId: id,
  status: z.enum(['failed', 'pending', 'active']).optional(),
})

export const virtualAccountRow = z.object({
  id,
  contact: z.object({ id, name: z.string() }),
  status: virtualAccountStatus,
  reason: z.object({ code: virtualAccountFailure, words: z.string() }).nullable(),
  account: z
    .object({ bankName: z.string(), accountName: z.string(), accountNumber: z.string() })
    .nullable(),
  updatedAt: z.iso.datetime(),
})
export type VirtualAccountRow = z.infer<typeof virtualAccountRow>
export const virtualAccountList = paginated(virtualAccountRow)

export const retryVirtualAccountsInput = z.strictObject({
  entityId: id,
  /** None: every failed row of the company (Try all again). */
  ids: z.array(id).min(1).max(100).optional(),
})
export const retryVirtualAccountsOutput = z.object({ queued: z.number().int().min(0) })

export const saleAccountInput = z.strictObject({ subscriptionId: id })
export const saleAccount = z
  .object({
    bankName: z.string(),
    accountName: z.string(),
    accountNumber: z.string(),
    /**
     * Vento Real Estate's console has Paystack paused for the company (B6, decision 4): staff
     * still see the account, but it isn't on letters or the payment page.
     */
    pausedByVento: z.boolean(),
  })
  .nullable()
export type SaleAccount = z.infer<typeof saleAccount>
