import { createHash } from 'node:crypto'
import { lagosTodayIso } from '@vento/shared'
import type {
  BindScope,
  DedicatedAccount,
  GatewayFailure,
  GatewayResult,
  InitializeInput,
  NewCustomer,
  PaystackCustomer,
  PaystackGateway,
  PaystackSettlement,
  PaystackTransport,
  SettlementTransaction,
  VerifiedTransaction,
} from './gateway'

// A deterministic stand-in for Paystack (plan §5; decision 0087): the default outside
// production, and what CI and e2e run against. It never touches the network. Words in the key
// script it, so the e2e world can reach every state:
// - `rejected`: every call answers 401 (Paystack didn't accept the key).
// - `novas`: virtual accounts unavailable for the business (a 400 on the providers call).
// - `slow`: every call times out.
// - `limit3`: the fourth virtual account is refused (Paystack's account limit).
// - `other`: a different Paystack account from keys without it, in the same mode.
// Listing a customer's accounts takes the customer's id; a code is refused (400).
// Within one organization (the bind scope), keys of one mode otherwise share one account, so a
// rotated key sees the same customers and accounts; another organization (another e2e world)
// never shares state, even with the same test key, and its ids and numbers differ. Like Paystack (unverified there), a customer is keyed by email: creating one with
// an email already used returns the same customer. Account numbers are "99" and 8 digits from a
// hash of the customer, at "Test Bank", named "VENTO/<FIRST LAST>".
// Finance slice 12: a transfer reference `fake-tr-<kobo>-<customer code>-<n>` verifies as a
// successful naira transfer of that many kobo into that customer's account, paid now, in the key's
// mode (`fake-ab-…` the same, abandoned). Any other reference is unknown (404), and so is every
// transaction id. The e2e world signs webhooks naming such references.
// Finance slice 12 PR 2: Initialize keeps the checkout in memory (this process only) and answers
// `<origin>/api/fake-paystack/checkout/<reference>`, the fake's own checkout page
// (fake-checkout.routes.ts), whose Pay and Cancel go back to the callback as Paystack does. Until
// Pay, Verify answers `abandoned` for it (as Paystack does for an unfinished checkout); after
// Pay, a successful card payment of the amount asked, with the metadata sent. Requery answers
// that Paystack is checking.
// Finance slice 13: every reference Verify answered `success` is kept (this process only) and paid
// out the same Lagos day it was paid, one settlement a day, Paystack's fee being 1.5% plus ₦100
// (the ₦100 waived under ₦2,500), capped at ₦2,000: the fake's own rule, not Paystack's
// published one, and Verify sends no fee so the settlement fills it. Words in the key script the
// settlements: `short2000` pays ₦2,000.00 less than its payments, `deducted` takes a ₦2,000.00
// deduction, `unknownref` adds a ₦1,000.00 payment no Verify knows (keys take letters and digits
// only, so the plan's `short-2000` is written without the hyphen).

const TEST_BANK = { slug: 'test-bank', bankName: 'Test Bank', bankId: '9999' } as const

type Paid = { kobo: string; paidAt: string; currency: string }

type Account = {
  customers: Map<string, PaystackCustomer & { name: string }>
  dvas: Map<string, DedicatedAccount>
  /** Successful references Verify answered, to pay out (slice 13). */
  paid: Map<string, Paid>
}

/** The fake's fee on `kobo` (see above): integer kobo, BigInt so nothing rounds. */
export function fakeFeeKobo(kobo: string): string {
  const k = BigInt(kobo)
  const flat = k >= 250_000n ? 10_000n : 0n
  // 1.5% to the kobo, half-up (the house rule), in integers: (k × 15 + 500) ÷ 1000.
  const fee = (k * 15n + 500n) / 1000n + flat
  return (fee > 200_000n ? 200_000n : fee).toString()
}

const FAKE_SHORT_KOBO = 200_000n
const FAKE_UNKNOWN_KOBO = '100000'

const pageOf = <T>(all: T[], page: number, perPage: number) => ({
  items: all.slice((page - 1) * perPage, page * perPage),
  pageCount: Math.max(1, Math.ceil(all.length / perPage)),
  skipped: 0,
})

const digits = (seed: string, n: number) =>
  BigInt(`0x${createHash('sha256').update(seed).digest('hex').slice(0, 15)}`)
    .toString()
    .padStart(n, '0')
    .slice(-n)

const fail = (status: number, message: string): GatewayFailure => ({
  ok: false,
  kind:
    status === 401
      ? 'rejected'
      : status === 404
        ? 'not_found'
        : status === 0
          ? 'unavailable'
          : 'refused',
  status,
  message,
})

const ok = <T>(data: T): GatewayResult<T> => ({ ok: true, data })

/** `fake-tr-247916700-CUS_123456789012-1`: the transfer the e2e world's webhook names. */
export const FAKE_TRANSFER = /^fake-(tr|ab)-(\d{1,15})-(CUS_[A-Za-z0-9]+)-([A-Za-z0-9]{1,20})$/

/** The reference of a fake transfer of `kobo` to `customerCode`'s account (the `n`th). */
export const fakeTransferReference = (kobo: string, customerCode: string, n: number | string) =>
  `fake-tr-${kobo}-${customerCode}-${n}`

function accountKey(secretKey: string, scope?: BindScope): string {
  const mode = secretKey.startsWith('sk_live_') ? 'live' : 'test'
  const account = secretKey.includes('other') ? `${mode}:other` : mode
  return `${scope?.organizationId ?? 'unscoped'}|${account}`
}

/** A checkout the fake started: Pay and Cancel on its page move it on. */
export type FakeCheckout = {
  scope: string
  input: InitializeInput
  state: 'open' | 'paid' | 'cancelled'
  paidAt: string | null
}

export type FakeTransport = PaystackTransport & {
  kind: 'fake'
  /** The fake checkout page's state, by our reference. */
  checkouts: Map<string, FakeCheckout>
}

export function isFakeTransport(t: PaystackTransport): t is FakeTransport {
  return t.kind === 'fake' && 'checkouts' in t
}

/** The fake checkout page's address for `reference`. */
export const fakeCheckoutUrl = (origin: string, reference: string) =>
  `${origin.replace(/\/$/, '')}/api/fake-paystack/checkout/${encodeURIComponent(reference)}`

export function createFakeTransport(o: { origin?: string } = {}): FakeTransport {
  const origin = o.origin ?? 'http://localhost:5173'
  const checkouts = new Map<string, FakeCheckout>()
  const accounts = new Map<string, Account>()
  const accountFor = (key: string): Account => {
    let a = accounts.get(key)
    if (!a) {
      a = { customers: new Map(), dvas: new Map(), paid: new Map() }
      accounts.set(key, a)
    }
    return a
  }

  function bind(secretKey: string, scope?: BindScope): PaystackGateway {
    const mode = secretKey.startsWith('sk_live_') ? 'live' : 'test'
    const scopeKey = accountKey(secretKey, scope)
    const state = accountFor(scopeKey)
    const blocked = (): GatewayFailure | null => {
      if (secretKey.includes('rejected')) return fail(401, 'Invalid key')
      if (secretKey.includes('slow')) return fail(0, "Paystack didn't answer in time.")
      return null
    }
    const guarded = async <T>(run: () => GatewayResult<T>): Promise<GatewayResult<T>> =>
      blocked() ?? run()
    const customerByCode = (code: string) =>
      [...state.customers.values()].find((c) => c.code === code)
    /** A successful answer is paid out later (first answer wins: its paid-at is kept). */
    const keep = (v: VerifiedTransaction): VerifiedTransaction => {
      if (v.status === 'success' && v.paidAt && !state.paid.has(v.reference)) {
        state.paid.set(v.reference, { kobo: v.amountKobo, paidAt: v.paidAt, currency: v.currency })
      }
      return v
    }
    /** The day's payments as Paystack's settlement lines, with any scripted unknown one. */
    const linesOf = (day: string): SettlementTransaction[] => {
      const lines = [...state.paid]
        .filter(([, p]) => lagosTodayIso(new Date(p.paidAt)) === day)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([reference, p]) => ({
          reference,
          amountKobo: p.kobo,
          requestedAmountKobo: p.kobo,
          feesKobo: fakeFeeKobo(p.kobo),
          currency: p.currency,
        }))
      if (secretKey.includes('unknownref') && lines.length > 0) {
        lines.push({
          reference: `fake-unknown-${day}`,
          amountKobo: FAKE_UNKNOWN_KOBO,
          requestedAmountKobo: FAKE_UNKNOWN_KOBO,
          feesKobo: fakeFeeKobo(FAKE_UNKNOWN_KOBO),
          currency: 'NGN',
        })
      }
      return lines
    }
    const settlementIdOf = (day: string) => digits(`${scopeKey}|settlement:${day}`, 9)
    const settlementOf = (day: string): PaystackSettlement => {
      const lines = linesOf(day)
      const processed = lines.reduce((t, l) => t + BigInt(l.amountKobo), 0n)
      const fees = lines.reduce((t, l) => t + BigInt(l.feesKobo ?? '0'), 0n)
      const short = secretKey.includes('short2000') ? FAKE_SHORT_KOBO : 0n
      const deducted = secretKey.includes('deducted') ? FAKE_SHORT_KOBO : 0n
      const total = processed - fees - short
      return {
        id: settlementIdOf(day),
        status: 'success',
        currency: lines[0]?.currency ?? 'NGN',
        totalProcessedKobo: processed.toString(),
        totalFeesKobo: fees.toString(),
        totalAmountKobo: total.toString(),
        effectiveAmountKobo: (total - deducted).toString(),
        deductionsKobo: deducted > 0n ? deducted.toString() : null,
        settlementDate: `${day}T00:00:00.000Z`,
        domain: mode,
      }
    }
    const days = () =>
      [...new Set([...state.paid.values()].map((p) => lagosTodayIso(new Date(p.paidAt))))].sort()

    return {
      checkKey: () => guarded(() => ok({ currencies: ['NGN'] })),
      providers: () =>
        guarded(() =>
          secretKey.includes('novas')
            ? fail(400, 'Dedicated NUBAN not available for this business')
            : ok([{ ...TEST_BANK }]),
        ),
      fetchDedicatedAccount: (id) =>
        guarded(() => {
          const dva = state.dvas.get(id)
          return dva ? ok({ ...dva }) : fail(404, 'Dedicated account not found')
        }),
      fetchCustomer: (code) =>
        guarded(() => {
          const c = customerByCode(code)
          return c
            ? ok({ id: c.id, code: c.code, email: c.email })
            : fail(404, 'Customer not found')
        }),
      createCustomer: (input: NewCustomer) =>
        guarded(() => {
          const existing = state.customers.get(input.email)
          if (existing) return ok({ id: existing.id, code: existing.code, email: existing.email })
          const c = {
            id: digits(`${scopeKey}|id:${input.email}`, 8),
            code: `CUS_${digits(`${scopeKey}|code:${input.email}`, 12)}`,
            email: input.email,
            name: `${input.firstName} ${input.lastName}`.toUpperCase(),
          }
          state.customers.set(input.email, c)
          return ok({ id: c.id, code: c.code, email: c.email })
        }),
      createDedicatedAccount: (input) =>
        guarded(() => {
          const c =
            customerByCode(input.customer) ??
            [...state.customers.values()].find((x) => x.id === input.customer)
          if (!c) return fail(404, 'Customer not found')
          const existing = [...state.dvas.values()].find((d) => d.customerCode === c.code)
          if (existing) return fail(400, 'Customer already has an active dedicated account')
          if (secretKey.includes('limit3') && state.dvas.size >= 3) {
            return fail(400, 'You have reached the limit of dedicated accounts for your business')
          }
          const dva: DedicatedAccount = {
            id: digits(`${scopeKey}|dva:${c.code}`, 7),
            accountNumber: `99${digits(`${scopeKey}|nuban:${c.code}`, 8)}`,
            accountName: `VENTO/${c.name}`,
            bankName: TEST_BANK.bankName,
            bankSlug: input.preferredBank,
            active: true,
            customerCode: c.code,
          }
          state.dvas.set(dva.id, dva)
          return ok({ ...dva })
        }),
      // `?customer=` takes Paystack's customer id (an integer). A code is refused, so a caller
      // passing one is caught here (Paystack's own answer to a code is *unverified*).
      listDedicatedAccounts: (input) =>
        guarded(() => {
          if (!/^[0-9]+$/.test(input.customer)) {
            return fail(400, 'Customer ID must be an integer')
          }
          const c = [...state.customers.values()].find((x) => x.id === input.customer)
          if (!c) return ok([])
          return ok([...state.dvas.values()].filter((d) => d.customerCode === c.code && d.active))
        }),
      verifyTransaction: (reference) =>
        guarded(() => {
          const card = checkouts.get(reference)
          if (card && card.scope === scopeKey)
            return ok(keep(cardTransaction(card, scopeKey, mode)))
          const m = FAKE_TRANSFER.exec(reference)
          if (!m) return fail(404, 'Transaction reference not found')
          const [, kind, kobo = '0', code = ''] = m
          const dva = [...state.dvas.values()].find((d) => d.customerCode === code)
          const customer = customerByCode(code)
          const transfer: VerifiedTransaction = {
            id: digits(`${scopeKey}|tx:${reference}`, 10),
            reference,
            status: kind === 'ab' ? 'abandoned' : 'success',
            domain: mode,
            amountKobo: String(Number(kobo)),
            requestedAmountKobo: String(Number(kobo)),
            feesKobo: null,
            currency: 'NGN',
            paidAt: kind === 'ab' ? null : new Date().toISOString(),
            channel: 'dedicated_nuban',
            customerCode: code,
            receiverAccountNumber: dva?.accountNumber ?? null,
            senderName: customer?.name ?? null,
            narration: null,
            metadata: null,
          }
          return ok(keep(transfer))
        }),
      fetchTransaction: () => guarded(() => fail(404, 'Transaction not found')),
      initializeTransaction: (input) =>
        guarded(() => {
          if (checkouts.has(input.reference)) return fail(400, 'Duplicate Transaction Reference')
          checkouts.set(input.reference, { scope: scopeKey, input, state: 'open', paidAt: null })
          return ok({
            authorizationUrl: fakeCheckoutUrl(origin, input.reference),
            reference: input.reference,
          })
        }),
      requeryDedicatedAccount: () => guarded(() => ok({ queued: true as const })),
      // Newest first, as Paystack lists them (unverified).
      listSettlements: (input) =>
        guarded(() => {
          const inWindow = days()
            .filter((d) => d >= input.from && d <= input.to)
            .reverse()
            .map(settlementOf)
          return ok(pageOf(inWindow, input.page, input.perPage))
        }),
      listSettlementTransactions: (id, input) =>
        guarded(() => {
          const day = days().find((d) => settlementIdOf(d) === id)
          if (!day) return fail(404, 'Settlement not found')
          return ok(pageOf(linesOf(day), input.page, input.perPage))
        }),
    }
  }

  return { kind: 'fake', bind, checkouts }
}

/** What Verify answers for a fake card checkout: abandoned until Pay, then a card payment. */
function cardTransaction(c: FakeCheckout, scopeKey: string, mode: 'test' | 'live') {
  const paid = c.state === 'paid'
  const transaction: VerifiedTransaction = {
    id: digits(`${scopeKey}|tx:${c.input.reference}`, 10),
    reference: c.input.reference,
    status: paid ? 'success' : 'abandoned',
    domain: mode,
    amountKobo: c.input.amountKobo,
    requestedAmountKobo: c.input.amountKobo,
    feesKobo: null,
    currency: c.input.currency,
    paidAt: paid ? c.paidAt : null,
    channel: 'card',
    customerCode: `CUS_${digits(`${scopeKey}|code:${c.input.email}`, 12)}`,
    receiverAccountNumber: null,
    senderName: null,
    narration: null,
    metadata: { ...c.input.metadata },
  }
  return transaction
}
