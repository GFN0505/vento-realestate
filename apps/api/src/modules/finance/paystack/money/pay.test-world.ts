import { sql } from 'drizzle-orm'
import { createApp } from '@/app'
import type { Auth } from '@/auth/auth'
import type { DbOrTx } from '@/db/client'
import { env } from '@/env'
import { createFakeTransport, type FakeTransport } from '@/integrations/paystack/fake'
import type { PaystackTransport } from '@/integrations/paystack/gateway'
import { createRateLimiter, type RateLimiter } from '@/lib/rate-limit'
import type { MinimumSpeed } from '@/lib/read-limited'
import { TODAY } from '@/modules/sales/sales.test-world'
import type { ProofSlots } from '@/public/pay-proof-slots'
import { setOverride } from '@/test/factories'
import type { CheckoutDeps } from './checkout'
import { type MoneyWorld, moneyWorld } from './money.test-world'
import { payLinkOf } from './pay-links'

// Finance slice 12 PR 2's world (plan §9 "Pay links"): PR 1's money world (Victoria Gardens Dev.
// Ltd connected to Paystack, Adaeze's A-02 sale on 24 months) with the fake Paystack's checkouts,
// the app on the test transaction, and helpers for a link, a POST of an amount, the fake's Pay
// and a checkout's row. The work after a page's answer is collected so a test can await it.
// No test reaches Paystack.

export type CheckoutRow = {
  id: string
  reference: string
  status: string
  amount: string
  attempts: number
  next_check_at: string | null
  expires_at: string
  subscription_id: string
  provider_message: string | null
}

export async function payWorld(
  tx: DbOrTx,
  o: {
    transport?: PaystackTransport
    limiter?: RateLimiter
    budgetMs?: number
    /** B2's payment page (`finance.payment_page`); off by default, so slice 12's card page. */
    page?: boolean
    startBudgetMs?: number
    /** "I've sent it" with a file: the slowest its body may arrive (B3b). */
    proofSpeed?: MinimumSpeed
    /** `TRANSFER_PROOF_UPLOADS` (S-M3): on here unless a test turns it off. */
    proofUploads?: boolean
    /** Upload slots shared between worlds (one company's stalls, another's buyer). */
    proofSlots?: ProofSlots
  } = {},
) {
  const w: MoneyWorld = await moneyWorld(tx)
  if (!o.page) await cardOnly(tx, w)
  const fake: FakeTransport = createFakeTransport({ origin: env.WEB_ORIGIN })
  const transport = o.transport ?? fake
  const after: Promise<void>[] = []
  const app = createApp({
    db: tx as Parameters<typeof createApp>[0]['db'],
    auth: {} as Auth,
    mailer: w.mailer,
    storage: w.storage,
    paystack: transport,
    webhookFollowUp: null,
    rateLimiter: o.limiter ?? createRateLimiter(false),
    publicRateLimiter: o.limiter ?? createRateLimiter(false),
    payAfterResponse: (work) => {
      after.push(work())
    },
    payFinishBudgetMs: o.budgetMs ?? 10_000,
    ...(o.startBudgetMs && { payStartBudgetMs: o.startBudgetMs }),
    ...(o.proofSpeed && { payProofSpeed: o.proofSpeed }),
    payProofUploads: o.proofUploads ?? true,
    ...(o.proofSlots && { payProofSlots: o.proofSlots }),
  })
  /** The sale's link token (made on first use). */
  const tokenOf = async (saleId = w.adaezeSale) => {
    const url = await payLinkOf(tx, w.org.id, saleId)
    if (!url) throw new Error('no pay link')
    const token = url.split('/pay/')[1]
    if (!token) throw new Error('no token')
    return token
  }
  /** A POST of the form's amount, from our own origin unless told otherwise. */
  const post = (token: string, amount: string, origin: string | null = env.WEB_ORIGIN) =>
    app.request(`/pay/${token}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        ...(origin && { origin }),
      },
      body: new URLSearchParams({ amount }).toString(),
    })
  /** The checkout a redirect names (its reference is the last path part). */
  const referenceOf = (res: Response) => {
    const at = res.headers.get('location') ?? ''
    return decodeURIComponent(at.split('/').at(-1) ?? '')
  }
  /** The buyer pays on the fake's checkout page. */
  const pay = (reference: string) => {
    const k = fake.checkouts.get(reference)
    if (!k) throw new Error('no fake checkout')
    k.state = 'paid'
    k.paidAt = new Date().toISOString()
  }
  const checkoutOf = async (reference: string) => {
    const r = await tx.execute<CheckoutRow>(sql`select id, reference, status::text as status,
        amount::text as amount, attempts, next_check_at::text as next_check_at,
        expires_at::text as expires_at, subscription_id, provider_message
      from paystack_checkouts where organization_id = ${w.org.id} and reference = ${reference}`)
    const row = r.rows[0]
    if (!row) throw new Error('no checkout')
    return row
  }
  /** Moves a checkout's clock back `minutes`, as if it started that long ago. */
  const age = (reference: string, minutes: number) =>
    tx.execute(sql`set local session_replication_role = replica`).then(async () => {
      await tx.execute(sql`update paystack_checkouts
        set created_at = created_at - make_interval(mins => ${minutes}),
          expires_at = expires_at - make_interval(mins => ${minutes}),
          next_check_at = case when next_check_at is null then null
            else next_check_at - make_interval(mins => ${minutes}) end
        where organization_id = ${w.org.id} and reference = ${reference}`)
      await tx.execute(sql`set local session_replication_role = origin`)
    })
  const checkoutDeps = (t: PaystackTransport = transport): CheckoutDeps => ({
    db: tx,
    transport: t,
    liveKeys: false,
    today: TODAY,
    webOrigin: env.WEB_ORIGIN,
    checkoutHosts: ['checkout.paystack.com'],
  })
  const settled = () => Promise.all(after.splice(0))
  return {
    ...w,
    db: tx,
    fake,
    transport,
    app,
    tokenOf,
    post,
    referenceOf,
    pay,
    checkoutOf,
    age,
    checkoutDeps,
    settled,
  }
}
export type PayWorld = Awaited<ReturnType<typeof payWorld>>

/** The receipts the sale has, oldest first. */
export async function receiptsOf(tx: DbOrTx, organizationId: string, saleId: string) {
  const r = await tx.execute<{ id: string; amount: string; method: string; number: number }>(sql`
    select id, amount::text as amount, method::text as method, number from receipts
    where organization_id = ${organizationId} and subscription_id = ${saleId}
    order by number`)
  return r.rows
}

/** The payment page off for this organization: slice 12's card-only page and links (B2 §9). */
export function cardOnly(tx: DbOrTx, w: Pick<MoneyWorld, 'org'>) {
  return setOverride(tx, w.org, { kind: 'release', key: 'finance.payment_page', enabled: false })
}
