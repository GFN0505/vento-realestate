import { z } from 'zod'
import {
  cutMessage,
  type DedicatedAccount,
  type GatewayFailure,
  type GatewayResult,
  type PaystackGateway,
  type PaystackTransport,
  type VerifiedTransaction,
} from './gateway'

// Paystack over HTTPS (plan §5): native fetch to api.paystack.co with the bearer key, an 8 s
// timeout per call and no retries inside a call (the rows retry, with their own backoff). Each
// body is parsed with zod and only the fields used are kept. Paystack's `message` is cut to 200
// characters and returned, never logged; nothing here logs a key, a body or a customer.

export const PAYSTACK_API = 'https://api.paystack.co'

export const CALL_TIMEOUT_MS = 8_000

export type HttpTransportOptions = {
  /** Tests pass a stub; setup-env.ts fails any real request to Paystack from a test. */
  fetch?: typeof fetch
  baseUrl?: string
  timeoutMs?: number
}

const paystackId = z.union([z.number(), z.string()]).transform(String)

const envelope = <T extends z.ZodType>(data: T) =>
  z.object({ status: z.literal(true), message: z.string().optional(), data })

const accountShape = z.object({
  id: paystackId,
  account_number: z.string(),
  account_name: z.string(),
  active: z.boolean().optional(),
  bank: z.object({ name: z.string(), slug: z.string() }).optional(),
  provider: z.object({ provider_slug: z.string(), bank_name: z.string() }).optional(),
  customer: z.object({ customer_code: z.string() }).nullish(),
})

function accountOf(a: z.infer<typeof accountShape>, customerCode?: string): DedicatedAccount {
  return {
    id: a.id,
    accountNumber: a.account_number,
    accountName: a.account_name,
    bankName: a.bank?.name ?? a.provider?.bank_name ?? '',
    bankSlug: a.bank?.slug ?? a.provider?.provider_slug ?? '',
    active: a.active ?? true,
    customerCode: a.customer?.customer_code ?? customerCode ?? null,
  }
}

/** Integer kobo only: a float or a negative is a body we can't trust. */
const kobo = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).transform(String)

/** `metadata` as an object, a JSON string of one, or empty (Paystack's sample sends ""). */
const metadata = z
  .union([z.record(z.string(), z.unknown()), z.string(), z.null()])
  .optional()
  .transform((m): Record<string, unknown> | null => {
    if (m === undefined || m === null) return null
    if (typeof m !== 'string') return m
    try {
      const parsed: unknown = JSON.parse(m)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null
    } catch {
      return null
    }
  })

const text = z.string().nullish()

const transactionShape = z.object({
  id: paystackId,
  reference: z.string().min(1),
  status: z.string(),
  domain: z.enum(['test', 'live']),
  amount: kobo,
  requested_amount: kobo.nullish(),
  fees: kobo.nullish(),
  currency: z.string(),
  paid_at: text,
  paidAt: text,
  channel: z.string(),
  metadata,
  customer: z.object({ customer_code: text }).nullish(),
  authorization: z
    .object({ receiver_bank_account_number: text, sender_name: text, narration: text })
    .nullish(),
})

function transactionOf(t: z.output<typeof transactionShape>): VerifiedTransaction {
  return {
    id: t.id,
    reference: t.reference,
    status: t.status,
    domain: t.domain,
    amountKobo: t.amount,
    requestedAmountKobo: t.requested_amount ?? null,
    feesKobo: t.fees ?? null,
    currency: t.currency.toUpperCase(),
    paidAt: t.paid_at ?? t.paidAt ?? null,
    channel: t.channel,
    customerCode: t.customer?.customer_code ?? null,
    receiverAccountNumber: t.authorization?.receiver_bank_account_number ?? null,
    senderName: t.authorization?.sender_name ?? null,
    narration: t.authorization?.narration ?? null,
    metadata: t.metadata,
  }
}

const schemas = {
  balance: envelope(z.array(z.object({ currency: z.string(), balance: z.number() }))),
  providers: envelope(
    z.array(z.object({ provider_slug: z.string(), bank_id: paystackId, bank_name: z.string() })),
  ),
  customer: envelope(z.object({ id: paystackId, customer_code: z.string(), email: z.string() })),
  account: envelope(accountShape),
  // The documented sample of Fetch Dedicated Account is a customer holding the account.
  customerWithAccount: envelope(
    z.object({ customer_code: z.string(), dedicated_account: accountShape }),
  ),
  accounts: envelope(z.array(accountShape)),
  transaction: envelope(transactionShape),
  initialized: envelope(
    z.object({ authorization_url: z.string().min(1), reference: z.string().min(1) }),
  ),
  // Requery answers `{ status: true, message }` with no data.
  requeried: z.object({ status: z.literal(true), message: z.string().optional() }),
}

const PROVIDER_KEY = /(sk|pk)_(test|live)_[A-Za-z0-9]+/g

/**
 * Paystack's words with the key taken out, before they are cut, stored or shown: an answer can
 * echo the key it was sent ("Invalid key sk_test_…"), and the message lands on the connection row
 * and the screen.
 */
export function scrubMessage(message: string, secretKey: string): string {
  const withoutKey = secretKey ? message.split(secretKey).join('••••') : message
  return withoutKey.replace(PROVIDER_KEY, '••••')
}

function failure(status: number, message: string, retryAfter?: number): GatewayFailure {
  const kind =
    status === 401
      ? 'rejected'
      : status === 404
        ? 'not_found'
        : status === 429
          ? 'limited'
          : status >= 400 && status < 500
            ? 'refused'
            : 'unavailable'
  return {
    ok: false,
    kind,
    status,
    message: cutMessage(message),
    ...(retryAfter !== undefined && { retryAfter }),
  }
}

/** `Retry-After` in seconds (Paystack's form is undocumented; a date is read too). */
function retryAfterOf(header: string | null): number | undefined {
  if (!header) return undefined
  const seconds = Number(header)
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds)
  const at = Date.parse(header)
  return Number.isNaN(at) ? undefined : Math.max(0, Math.ceil((at - Date.now()) / 1000))
}

const messageOf = (body: unknown): string | null =>
  body && typeof body === 'object' && 'message' in body && typeof body.message === 'string'
    ? body.message
    : null

type Call = { method: 'GET' | 'POST'; path: string; body?: unknown }

function gatewayFor(secretKey: string, o: Required<HttpTransportOptions>): PaystackGateway {
  async function call<T extends z.ZodType>(
    c: Call,
    schema: T,
  ): Promise<GatewayResult<z.output<T>>> {
    let response: Response
    try {
      response = await o.fetch(`${o.baseUrl}${c.path}`, {
        method: c.method,
        headers: {
          authorization: `Bearer ${secretKey}`,
          accept: 'application/json',
          ...(c.body !== undefined && { 'content-type': 'application/json' }),
        },
        ...(c.body !== undefined && { body: JSON.stringify(c.body) }),
        signal: AbortSignal.timeout(o.timeoutMs),
        redirect: 'error',
      })
    } catch {
      return failure(0, "Paystack didn't answer in time.")
    }
    let body: unknown = null
    try {
      body = await response.json()
    } catch {
      body = null
    }
    if (!response.ok) {
      const words = scrubMessage(
        messageOf(body) ?? `Paystack answered ${response.status}.`,
        secretKey,
      )
      return failure(response.status, words, retryAfterOf(response.headers.get('retry-after')))
    }
    const parsed = schema.safeParse(body)
    if (!parsed.success) {
      // A 200 with `status: false` carries Paystack's refusal; anything else is unreadable.
      const words = messageOf(body)
      return words
        ? failure(400, scrubMessage(words, secretKey))
        : failure(502, 'Paystack sent an answer Vento Real Estate could not read.')
    }
    return { ok: true, data: parsed.data }
  }

  const map = <A, B>(r: GatewayResult<A>, f: (a: A) => B): GatewayResult<B> =>
    r.ok ? { ok: true, data: f(r.data) } : r

  return {
    async checkKey() {
      const r = await call({ method: 'GET', path: '/balance' }, schemas.balance)
      return map(r, (b) => ({ currencies: b.data.map((x) => x.currency) }))
    },
    async providers() {
      const r = await call(
        { method: 'GET', path: '/dedicated_account/available_providers' },
        schemas.providers,
      )
      return map(r, (b) =>
        b.data.map((p) => ({ slug: p.provider_slug, bankName: p.bank_name, bankId: p.bank_id })),
      )
    },
    async fetchDedicatedAccount(id) {
      const r = await call(
        { method: 'GET', path: `/dedicated_account/${encodeURIComponent(id)}` },
        z.union([schemas.account, schemas.customerWithAccount]),
      )
      return map(r, (b) =>
        'dedicated_account' in b.data
          ? accountOf(b.data.dedicated_account, b.data.customer_code)
          : accountOf(b.data),
      )
    },
    async fetchCustomer(code) {
      const r = await call(
        { method: 'GET', path: `/customer/${encodeURIComponent(code)}` },
        schemas.customer,
      )
      return map(r, (b) => ({ id: b.data.id, code: b.data.customer_code, email: b.data.email }))
    },
    async createCustomer(input) {
      const r = await call(
        {
          method: 'POST',
          path: '/customer',
          body: {
            email: input.email,
            first_name: input.firstName,
            last_name: input.lastName,
            phone: input.phone,
            metadata: input.metadata,
          },
        },
        schemas.customer,
      )
      return map(r, (b) => ({ id: b.data.id, code: b.data.customer_code, email: b.data.email }))
    },
    async createDedicatedAccount(input) {
      const r = await call(
        {
          method: 'POST',
          path: '/dedicated_account',
          body: { customer: input.customer, preferred_bank: input.preferredBank },
        },
        schemas.account,
      )
      return map(r, (b) => accountOf(b.data))
    },
    async listDedicatedAccounts(input) {
      const query = new URLSearchParams({ customer: input.customer, active: 'true' })
      const r = await call(
        { method: 'GET', path: `/dedicated_account?${query.toString()}` },
        schemas.accounts,
      )
      return map(r, (b) => b.data.map((a) => accountOf(a)))
    },
    async verifyTransaction(reference) {
      const r = await call(
        { method: 'GET', path: `/transaction/verify/${encodeURIComponent(reference)}` },
        schemas.transaction,
      )
      return map(r, (b) => transactionOf(b.data))
    },
    async fetchTransaction(id) {
      const r = await call(
        { method: 'GET', path: `/transaction/${encodeURIComponent(id)}` },
        schemas.transaction,
      )
      return map(r, (b) => transactionOf(b.data))
    },
    async initializeTransaction(input) {
      const r = await call(
        {
          method: 'POST',
          path: '/transaction/initialize',
          body: {
            email: input.email,
            // Paystack documents the amount as a string in the subunit: integer kobo as digits.
            amount: input.amountKobo,
            currency: input.currency,
            reference: input.reference,
            callback_url: input.callbackUrl,
            // "Stringified JSON object" (Paystack's words).
            metadata: JSON.stringify(input.metadata),
            channels: [...input.channels],
          },
        },
        schemas.initialized,
      )
      return map(r, (b) => ({
        authorizationUrl: b.data.authorization_url,
        reference: b.data.reference,
      }))
    },
    async requeryDedicatedAccount(input) {
      const query = new URLSearchParams({
        account_number: input.accountNumber,
        provider_slug: input.providerSlug,
        date: input.date,
      })
      const r = await call(
        { method: 'GET', path: `/dedicated_account/requery?${query.toString()}` },
        schemas.requeried,
      )
      return map(r, () => ({ queued: true as const }))
    },
  }
}

export function createHttpTransport(options: HttpTransportOptions = {}): PaystackTransport {
  const o: Required<HttpTransportOptions> = {
    // Read at call time, so the test network guard (setup-env.ts) sees every request.
    fetch: options.fetch ?? ((input, init) => globalThis.fetch(input, init)),
    baseUrl: options.baseUrl ?? PAYSTACK_API,
    timeoutMs: options.timeoutMs ?? CALL_TIMEOUT_MS,
  }
  return { kind: 'http', bind: (secretKey) => gatewayFor(secretKey, o) }
}
