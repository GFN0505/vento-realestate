import { receiptRef, toKobo } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { paystackFor } from '@/integrations/paystack/client'
import { fakeCheckoutUrl, isFakeTransport } from '@/integrations/paystack/fake'
import { cutMessage } from '@/integrations/paystack/gateway'
import { paystackStoppedSql } from '../stops'
import { lineageKey } from './lineage'
import type { LinkFacts } from './pay-links'
import { type SettleDeps, type Settled, settleReference } from './settle'

// A checkout from a card payment link (Finance slice 12 plan §2 rule 13; decision 0090). Start:
// the checkout row is written first (our reference `vnt-<id>`), then Paystack's Initialize is
// called with nothing held, and the buyer goes to Paystack only if the address is https on an
// allowed checkout host (no open redirect). Finish: the callback verifies and settles our
// reference with an 8 s budget; past it, the page says Paystack is still confirming, and the
// webhook or the checkout sweep finishes the work (the reference settles once, 0089).

/** Checks at 2, 10 and 60 minutes, then at 24 hours (plan §2 rule 13), from the start. */
export const CHECK_SCHEDULE_MINUTES = [2, 10, 60, 24 * 60] as const
const EXPIRES_MINUTES = 24 * 60
/** Initialize's channels: card, bank transfer and USSD (names from Paystack's docs). */
export const CHECKOUT_CHANNELS = ['card', 'bank_transfer', 'ussd'] as const
/** How long the done page waits for Paystack before saying it's still confirming. */
export const FINISH_BUDGET_MS = 8_000

export type CheckoutDeps = SettleDeps & {
  webOrigin: string
  /** Paystack's checkout hosts the buyer may be sent to (PAYSTACK_CHECKOUT_HOSTS). */
  checkoutHosts: readonly string[]
}

/**
 * `paused`: Vento Real Estate's console turned Paystack off for the company after the page was
 * drawn (B6). Nothing was written or sent to Paystack, so nothing can have been charged.
 */
export type Started = { kind: 'redirect'; url: string } | { kind: 'failed' } | { kind: 'paused' }

/** Where the buyer may be sent: https on an allowed host, or the fake's own page in development. */
export function allowedRedirect(url: string, deps: CheckoutDeps, reference: string): boolean {
  if (isFakeTransport(deps.transport)) return url === fakeCheckoutUrl(deps.webOrigin, reference)
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  return (
    parsed.protocol === 'https:' &&
    parsed.username === '' &&
    parsed.password === '' &&
    deps.checkoutHosts.includes(parsed.hostname.toLowerCase())
  )
}

async function failCheckout(db: DbOrTx, organizationId: string, id: string, why: string) {
  await db.execute(sql`update paystack_checkouts set status = 'failed', next_check_at = null,
      provider_message = ${cutMessage(why)}, updated_at = now()
    where organization_id = ${organizationId} and id = ${id} and status = 'open'`)
}

/**
 * Starts a checkout for `amount` (already checked against the sale: ₦100.00 to its balance) on a
 * link that opens and takes cards now. Never throws for Paystack: a refusal is a failed checkout.
 */
export async function startCheckout(
  deps: CheckoutDeps,
  link: LinkFacts & { linkId: string; email: string },
  token: string,
  amount: string,
): Promise<Started> {
  const c = link.connection
  if (!c) return { kind: 'failed' }
  const lineage = {
    organizationId: link.organizationId,
    entityId: link.entityId,
    accountRef: c.accountRef,
    mode: c.mode,
  }
  const key = await lineageKey(deps.db, lineage)
  if (!key?.secretKey || key.status !== 'live') return { kind: 'failed' }
  const made = await deps.db.execute<{ id: string; reference: string }>(sql`
    with n as (select uuidv7() as id)
    insert into paystack_checkouts (id, organization_id, entity_id, subscription_id, link_id,
      connection_id, account_ref, mode, reference, amount, expires_at, next_check_at)
    select n.id, ${link.organizationId}, ${link.entityId}, ${link.subscriptionId}, ${link.linkId},
      ${key.connectionId}, ${c.accountRef}, ${c.mode}::paystack_mode, 'vnt-' || n.id::text,
      ${amount}, now() + make_interval(mins => ${EXPIRES_MINUTES}),
      now() + make_interval(mins => ${CHECK_SCHEDULE_MINUTES[0]})
    from n
    -- Read again in the insert itself, not trusted from the page's facts: a pause between drawing
    -- the page and pressing Pay makes no checkout (security review S-L1). Only starting is gated;
    -- a checkout already open is still checked and settled by the callback, webhook and sweep.
    where not ${paystackStoppedSql(sql`${link.organizationId}::uuid`, sql`${link.entityId}::uuid`)}
    returning id, reference`)
  const checkout = made.rows[0]
  // Accepted window: a pause landing after this insert and before Initialize answers still lets
  // that one buyer pay at Paystack; the payment is receipted as money on its way (decision 5).
  if (!checkout) return { kind: 'paused' }
  const gateway = await paystackFor(
    deps.db,
    { organizationId: link.organizationId, id: key.connectionId, secretKey: key.secretKey },
    { transport: deps.transport },
  )
  const answer = await gateway.initializeTransaction({
    email: link.email,
    amountKobo: toKobo(amount),
    currency: 'NGN',
    reference: checkout.reference,
    callbackUrl: `${deps.webOrigin.replace(/\/$/, '')}/pay/${token}/done`,
    metadata: { vento_checkout: checkout.id, vento_subscription: link.subscriptionId },
    channels: CHECKOUT_CHANNELS,
  })
  if (!answer.ok) {
    // No answer (a timeout, a 5xx): Paystack may have made it, so it stays open and the sweep
    // checks it (three ways to get paid, plan §8.9). A refusal made nothing: failed.
    if (answer.kind !== 'unavailable') {
      await failCheckout(deps.db, link.organizationId, checkout.id, answer.message)
    }
    return { kind: 'failed' }
  }
  if (answer.data.reference !== checkout.reference) {
    await failCheckout(deps.db, link.organizationId, checkout.id, 'reference_differs')
    return { kind: 'failed' }
  }
  if (!allowedRedirect(answer.data.authorizationUrl, deps, checkout.reference)) {
    await failCheckout(deps.db, link.organizationId, checkout.id, 'redirect_refused')
    return { kind: 'failed' }
  }
  return { kind: 'redirect', url: answer.data.authorizationUrl }
}

export type Finished =
  | {
      kind: 'received'
      amount: string
      /** "RCT-0210"; empty when the money went to Unmatched money in. */
      receipts: string[]
      /** Fresh receipts to email after the page answers. */
      deliver: string[]
      /** Held in Unmatched money in: why, so the page says what happens next. */
      held: 'sale_closed' | 'other' | null
    }
  | { kind: 'confirming' }
  /** Paystack answered, but it isn't money we can take here (another mode, a reversal). */
  | { kind: 'unconfirmed' }
  | { kind: 'not_completed' }
  | { kind: 'unknown' }

type CheckoutRow = { id: string; account_ref: string; mode: 'test' | 'live'; status: string }

/** The checkout of this link with our reference, or null (another link's, or none). */
async function checkoutOfLink(db: DbOrTx, link: LinkFacts & { linkId: string }, reference: string) {
  const r = await db.execute<CheckoutRow>(sql`select id, account_ref, mode::text as mode,
      status::text as status
    from paystack_checkouts
    where organization_id = ${link.organizationId} and link_id = ${link.linkId}
      and reference = ${reference}`)
  return r.rows[0] ?? null
}

/**
 * The amount an earlier checkout of this link asked for (Try again keeps it), or null. Only this
 * link's own checkouts: a reference from another link reads nothing.
 */
export async function checkoutAmountOf(
  db: DbOrTx,
  link: LinkFacts & { linkId: string },
  reference: string,
): Promise<string | null> {
  const r = await db.execute<{ amount: string }>(sql`select amount::text as amount
    from paystack_checkouts
    where organization_id = ${link.organizationId} and link_id = ${link.linkId}
      and reference = ${reference}`)
  return r.rows[0]?.amount ?? null
}

async function receiptNumbers(db: DbOrTx, organizationId: string, ids: readonly string[]) {
  if (ids.length === 0) return []
  const r = await db.execute<{ number: number }>(sql`select number from receipts
    where organization_id = ${organizationId}
      and id in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
    order by number`)
  return r.rows.map((x) => receiptRef(x.number))
}

async function amountOf(db: DbOrTx, organizationId: string, transactionId: string) {
  const r = await db.execute<{ amount: string }>(sql`select amount::text as amount
    from paystack_transactions where organization_id = ${organizationId} and id = ${transactionId}`)
  return r.rows[0]?.amount ?? '0.00'
}

/** Paystack says the buyer didn't pay: nothing was charged, they may try again. */
const NOT_PAID = new Set(['abandoned', 'failed'])
/**
 * Paystack answered, but not with money this link can take: the buyer may have been charged, so
 * they are told to contact the company with our reference, never to pay again.
 */
const UNCONFIRMED = new Set([
  'test_payment',
  'mode_differs',
  'reference_differs',
  'reversed',
  'nothing_paid',
  'amount_too_large',
])

async function heldWhy(db: DbOrTx, organizationId: string, unmatchedId: string) {
  const r = await db.execute<{ reason: string }>(sql`select reason::text as reason
    from unmatched_money where organization_id = ${organizationId} and id = ${unmatchedId}`)
  return r.rows[0]?.reason === 'sale_closed' ? ('sale_closed' as const) : ('other' as const)
}

/**
 * The callback (`/pay/<token>/done?reference=`): verifies and settles our reference within
 * `budgetMs`. Abandoned or failed at Paystack is "not completed" (the checkout stays open for the
 * sweep, which expires it later); a slow or unreachable Paystack is "confirming".
 */
export async function finishCheckout(
  deps: CheckoutDeps,
  link: LinkFacts & { linkId: string },
  reference: string,
  budgetMs = FINISH_BUDGET_MS,
  /** Receipts a settle made after the page answered (past the budget): emailed then. */
  deliverLate?: (receiptIds: string[]) => void,
): Promise<Finished> {
  const k = await checkoutOfLink(deps.db, link, reference)
  if (!k) return { kind: 'unknown' }
  if (k.status === 'failed') return { kind: 'not_completed' }
  const settling = settleReference(deps, {
    organizationId: link.organizationId,
    entityId: link.entityId,
    accountRef: k.account_ref,
    mode: k.mode,
    reference,
  })
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), budgetMs)
  })
  const s: Settled | 'late' = await Promise.race([settling, late]).finally(() =>
    clearTimeout(timer),
  )
  if (s === 'late') {
    // Past the budget the settle carries on and commits; what it makes is emailed then, so a
    // receipt never waits for the sweep's missed-delivery pass.
    settling.then(
      (late) => {
        if (late.kind === 'receipted' && late.fresh) deliverLate?.(late.receiptIds)
      },
      () => undefined,
    )
    return { kind: 'confirming' }
  }
  if (s.kind === 'retry') return { kind: 'confirming' }
  if (s.kind === 'ignored') {
    if (NOT_PAID.has(s.why)) return { kind: 'not_completed' }
    return UNCONFIRMED.has(s.why) ? { kind: 'unconfirmed' } : { kind: 'confirming' }
  }
  const amount = await amountOf(deps.db, link.organizationId, s.transactionId)
  if (s.kind === 'queued') {
    const held = await heldWhy(deps.db, link.organizationId, s.unmatchedId)
    return { kind: 'received', amount, receipts: [], deliver: [], held }
  }
  return {
    kind: 'received',
    amount,
    receipts: await receiptNumbers(deps.db, link.organizationId, s.receiptIds),
    deliver: s.fresh ? s.receiptIds : [],
    held: null,
  }
}
