import { createHash, randomBytes } from 'node:crypto'
import {
  type Currency,
  PAY_LINK_WHY,
  type PayLinkOutput,
  paymentReference,
  subscriptionRef,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { env } from '@/env'
import { logger } from '@/lib/logger'
import { subscriptionInScope } from '@/modules/payments/receipt-access'
import { activeDataKey, type DataKey, dataKeyById } from '@/pii/keyring'
import { lockKycIds } from '@/pii/rotation'
import { openValueWith, sealValueWith } from '@/pii/sealed-values'
import { availabilityForOrganization } from '@/platform/snapshot'
import { paystackStoppedSql } from '../stops'
import { type FeatureCheck, liveKeysOn } from '../virtual-accounts/printable'

// Card payment links (Finance slice 12 plan §2 rule 12; decision 0090): one per sale, opened by a
// 128-bit token whose SHA-256 is the public lookup and whose sealed copy (field `payment_link`)
// lets a document or the sale page print the address again. Made lazily, the first time a
// document or the sale page needs one, with `insert … on conflict do nothing`, so two callers at
// once make one. The token is never logged, audited or stored in plain text.
//
// Two separate questions (owner-approved, decision 0091):
// - `linkOpens`: is the sale one a link may be used for at all (still taking money, its company
//   not archived)? Any currency: a foreign sale's page shows its own currency's bank account.
// - `takesCardNow`: can it take a card payment now (naira, `finance.paystack`, the company's live
//   connection, Paystack not paused by Vento Real Estate's console (B6), live mode where live
//   keys are on, and a buyer email Paystack's checkout needs)?
// Slice 12 printed the link, and opened the page, only when both held. Three ways to get paid B2
// (`finance.payment_page`): the page opens, and documents print the link, whenever the link
// opens; the card is one of the other ways to pay, offered only while `takesCardNow` holds.

const TOKEN_BYTES = 16
export const PAY_LINK_FIELD = 'payment_link'

/** base64url of 16 random bytes: 22 characters. */
export const PAY_TOKEN_SHAPE = /^[A-Za-z0-9_-]{22}$/

export function hashPayToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest()
}

export function payUrl(token: string): string {
  return `${env.WEB_ORIGIN.replace(/\/$/, '')}/pay/${token}`
}

/** One sale as a link sees it: the sale, its buyer's email, its company and live connection. */
export type LinkFacts = {
  linkId: string | null
  organizationId: string
  entityId: string
  subscriptionId: string
  number: string
  /** The payment reference with its check letter ("SUB0142G", B1). */
  reference: string
  currency: Currency
  status: string
  contactId: string
  buyerName: string
  email: string | null
  unitNumber: string
  projectName: string
  companyName: string
  /** The company's RC number, for the pages' legal footer. */
  companyRc: string | null
  companyArchived: boolean
  /** The company's live connection, or null. */
  connection: { id: string; accountRef: string; mode: 'test' | 'live' } | null
  /** Vento Real Estate's console has Paystack off for this company (B6, `stops.ts`). */
  paystackPaused: boolean
}

type FactsRow = {
  link_id: string | null
  organization_id: string
  entity_id: string
  subscription_id: string
  number: number
  currency: Currency
  status: string
  contact_id: string
  buyer_name: string
  email: string | null
  unit_number: string
  project_name: string
  company_name: string
  company_rc: string | null
  company_archived: boolean
  connection_id: string | null
  account_ref: string | null
  mode: 'test' | 'live' | null
  paystack_paused: boolean
}

const factsSelect = sql`
  select pl.id as link_id, s.organization_id, s.entity_id, s.id as subscription_id, s.number,
    s.currency, s.status::text as status, s.contact_id, c.name as buyer_name, c.email,
    u.number as unit_number, p.name as project_name, e.name as company_name,
    e.rc_number as company_rc, (e.status::text = 'archived') as company_archived,
    lc.id as connection_id, lc.account_ref, lc.mode::text as mode,
    ${paystackStoppedSql(sql`s.organization_id`, sql`s.entity_id`)} as paystack_paused
  from subscriptions s
  join contacts c on c.organization_id = s.organization_id and c.id = s.contact_id
  join units u on u.organization_id = s.organization_id and u.id = s.unit_id
  join projects p on p.organization_id = s.organization_id and p.id = s.project_id
  join entities e on e.organization_id = s.organization_id and e.id = s.entity_id
  left join payment_links pl on pl.organization_id = s.organization_id
    and pl.subscription_id = s.id
  left join paystack_connections lc on lc.organization_id = s.organization_id
    and lc.entity_id = s.entity_id and lc.status = 'live'`

const factsOf = (r: FactsRow): LinkFacts => ({
  linkId: r.link_id,
  organizationId: r.organization_id,
  entityId: r.entity_id,
  subscriptionId: r.subscription_id,
  number: subscriptionRef(r.number),
  reference: paymentReference(r.number),
  currency: r.currency,
  status: r.status,
  contactId: r.contact_id,
  buyerName: r.buyer_name,
  email: r.email,
  unitNumber: r.unit_number,
  projectName: r.project_name,
  companyName: r.company_name,
  companyRc: r.company_rc,
  companyArchived: r.company_archived,
  connection:
    r.connection_id && r.account_ref && r.mode
      ? { id: r.connection_id, accountRef: r.account_ref, mode: r.mode }
      : null,
  paystackPaused: r.paystack_paused === true,
})

/** The link a token opens, with its sale's facts: one indexed read by the token's hash. */
export async function linkFactsByToken(db: DbOrTx, token: string): Promise<LinkFacts | null> {
  const r = await db.execute<FactsRow>(sql`${factsSelect}
    where pl.token_hash = ${hashPayToken(token)}`)
  const row = r.rows[0]
  return row ? factsOf(row) : null
}

/** These sales of the organization (another's ids simply don't come back): one read. */
export async function linkFactsBySales(
  db: DbOrTx,
  organizationId: string,
  saleIds: readonly string[],
): Promise<LinkFacts[]> {
  if (saleIds.length === 0) return []
  const ids = sql.join(
    [...new Set(saleIds)].map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  const r = await db.execute<FactsRow>(sql`${factsSelect}
    where s.organization_id = ${organizationId} and s.id in (${ids})`)
  return r.rows.map(factsOf)
}

/** Sales a link may be used for: offered or active (a completed sale has nothing left to pay). */
const OPEN_FOR_LINKS = new Set(['offered', 'active'])

/** Does this link open at all (decision 0091's first question)? Any currency (B2). */
export function linkOpens(f: LinkFacts): boolean {
  return OPEN_FOR_LINKS.has(f.status) && !f.companyArchived
}

export type CardOptions = { features: FeatureCheck; liveKeys?: boolean }

/** Can it take a card payment now (decision 0091's second question)? */
export function takesCardNow(f: LinkFacts, o: CardOptions): boolean {
  return whyNoCard(f, o) === null
}

/** The page opens with the company's bank account, with or without Paystack (B2). */
export function payPageOn(features: FeatureCheck): boolean {
  return features.has('finance.payment_page')
}

/** Why a card payment can't be taken now, in the sale page's words, or null when it can. */
function whyNoCard(f: LinkFacts, o: CardOptions): string | null {
  const liveOnly = o.liveKeys ?? liveKeysOn()
  if (f.currency !== 'NGN') return PAY_LINK_WHY.notNaira(f.number, f.currency)
  if (!o.features.has('finance.paystack') || !f.connection) {
    return PAY_LINK_WHY.notConnected(f.companyName)
  }
  if (f.paystackPaused) return PAY_LINK_WHY.paused(f.companyName)
  if (liveOnly && f.connection.mode !== 'live') return PAY_LINK_WHY.testMode(f.companyName)
  if (!f.email) return PAY_LINK_WHY.noEmail(f.buyerName)
  return null
}

/** Why this sale has no link, or null when it may print one (B2: the page alone is enough). */
export function whyNoLink(f: LinkFacts, o: CardOptions): string | null {
  if (f.status === 'completed') return PAY_LINK_WHY.paid(f.number)
  if (!linkOpens(f)) return PAY_LINK_WHY.ended(f.number)
  if (payPageOn(o.features)) return null
  return whyNoCard(f, o)
}

/** May a document print this sale's link: the page is on, or a card can be taken now. */
function printsLink(f: LinkFacts, o: CardOptions): boolean {
  return linkOpens(f) && (payPageOn(o.features) || takesCardNow(f, o))
}

type KeyCache = Map<string, DataKey>

/** The address of a stored link, or null when its sealed copy can't be opened (a lost key). */
async function urlOfRow(
  db: DbOrTx,
  organizationId: string,
  row: { id: string; token_ciphertext: Buffer; token_key_id: string },
  keys: KeyCache,
): Promise<string | null> {
  try {
    let key = keys.get(row.token_key_id)
    if (!key) {
      key = await dataKeyById(db, organizationId, row.token_key_id)
      keys.set(row.token_key_id, key)
    }
    const token = openValueWith(
      key,
      { organizationId, rowId: row.id, field: PAY_LINK_FIELD },
      row.token_ciphertext,
    )
    return payUrl(token)
  } catch (error) {
    // The link still opens by its hash; the document prints the bank accounts without it.
    logger.warn('payment_link_unsealable', {
      organizationId,
      linkId: row.id,
      error: error instanceof Error ? error.name : 'unknown',
    })
    return null
  }
}

type LinkRow = {
  id: string
  subscription_id: string
  token_ciphertext: Buffer
  token_key_id: string
}

/**
 * The links of these sales, made where missing: one read of the existing ones, then one insert
 * for the rest (`on conflict do nothing`, so a caller at the same time makes the same one). The
 * addresses by sale id. The caller has already decided the sales may print one.
 */
async function ensureLinks(
  db: DbOrTx,
  organizationId: string,
  sales: readonly Pick<LinkFacts, 'subscriptionId' | 'entityId'>[],
): Promise<Map<string, string>> {
  if (sales.length === 0) return new Map()
  const ids = sales.map((s) => sql`${s.subscriptionId}::uuid`)
  const read = () =>
    db.execute<LinkRow>(sql`select id, subscription_id, token_ciphertext, token_key_id
      from payment_links where organization_id = ${organizationId}
        and subscription_id in (${sql.join(ids, sql`, `)})`)
  const rows = new Map((await read()).rows.map((r) => [r.subscription_id, r]))
  const missing = sales.filter((s) => !rows.has(s.subscriptionId))
  if (missing.length > 0) {
    // Under rotation's lock (the KYC one): a link sealed while `pii rotate-data-key` runs would
    // be sealed under the key it is retiring and missed by its re-seal.
    await db.transaction(async (tx) => {
      await lockKycIds(tx, organizationId)
      const key = await activeDataKey(tx, organizationId)
      const fresh = await tx.execute<{ id: string }>(
        sql`select uuidv7() as id from generate_series(1, ${missing.length})`,
      )
      const values = missing.map((s, i) => {
        const id = fresh.rows[i]?.id
        if (!id) throw new Error('uuidv7() returned too few ids')
        const token = randomBytes(TOKEN_BYTES).toString('base64url')
        const ref = { organizationId, rowId: id, field: PAY_LINK_FIELD }
        const sealed = sealValueWith(key, ref, token)
        return sql`(${id}::uuid, ${organizationId}::uuid, ${s.entityId}::uuid,
          ${s.subscriptionId}::uuid, ${hashPayToken(token)}, ${sealed.ciphertext}, ${sealed.keyId}::uuid)`
      })
      const made = await tx.execute<LinkRow>(sql`insert into payment_links (id, organization_id,
          entity_id, subscription_id, token_hash, token_ciphertext, token_key_id)
        values ${sql.join(values, sql`, `)}
        on conflict (organization_id, subscription_id) do nothing
        returning id, subscription_id, token_ciphertext, token_key_id`)
      for (const r of made.rows) rows.set(r.subscription_id, r)
    })
    // Another caller made some at the same time: read theirs (rare, so a second read is fine).
    if (rows.size < sales.length) {
      for (const r of (await read()).rows) rows.set(r.subscription_id, r)
    }
  }
  const keys: KeyCache = new Map()
  const out = new Map<string, string>()
  for (const [saleId, row] of rows) {
    const url = await urlOfRow(db, organizationId, row, keys)
    if (url) out.set(saleId, url)
  }
  return out
}

export type PayLinkOptions = { features?: FeatureCheck; liveKeys?: boolean }

/** The links of a batch, and whether they open the payment page (B2) or only the card page. */
export type PayLinks = { urls: Map<string, string>; page: boolean }

/**
 * The links new documents print for these sales (statements and reminders): only for sales
 * that may print one. One read of the sales, the organization's availability once (unless the
 * request's is passed), then `ensureLinks`. `page` says which words the document uses: "Pay
 * online" for the payment page, "Pay by card" as before.
 */
export async function payLinksWith(
  db: DbOrTx,
  organizationId: string,
  saleIds: readonly string[],
  o: PayLinkOptions = {},
): Promise<PayLinks> {
  if (saleIds.length === 0) return { urls: new Map(), page: false }
  const facts = (await linkFactsBySales(db, organizationId, saleIds)).filter(linkOpens)
  if (facts.length === 0) return { urls: new Map(), page: false }
  const features = o.features ?? (await availabilityForOrganization(db, organizationId))
  const card = { features, liveKeys: o.liveKeys }
  const printable = facts.filter((f) => printsLink(f, card))
  return { urls: await ensureLinks(db, organizationId, printable), page: payPageOn(features) }
}

/** The links by sale id (the same rule as `payLinksWith`). */
export async function payLinksFor(
  db: DbOrTx,
  organizationId: string,
  saleIds: readonly string[],
  o: PayLinkOptions = {},
): Promise<Map<string, string>> {
  return (await payLinksWith(db, organizationId, saleIds, o)).urls
}

/** One sale's link for a document, or undefined. */
export async function payLinkOf(
  db: DbOrTx,
  organizationId: string,
  saleId: string,
  o: PayLinkOptions = {},
): Promise<string | undefined> {
  return (await payLinksFor(db, organizationId, [saleId], o)).get(saleId)
}

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

/** `paystack.payLink` (Sales view): the sale's link, or why it has none. NOT_FOUND out of scope. */
export async function payLinkFor(
  ctx: Ctx,
  subscriptionId: string,
  o: { liveKeys?: boolean } = {},
): Promise<PayLinkOutput> {
  const sale = await subscriptionInScope(ctx.db, ctx, subscriptionId)
  const [facts] = await linkFactsBySales(ctx.db, ctx.organizationId, [sale.id])
  if (!facts) throw new Error('payLink: a sale in scope has no facts')
  const why = whyNoLink(facts, { features: ctx.features, liveKeys: o.liveKeys })
  if (why) return { url: null, why }
  const url = (await ensureLinks(ctx.db, ctx.organizationId, [facts])).get(sale.id)
  // The sealed copy can't be opened (a lost data key): nothing to copy, the documents say so too.
  return url ? { url } : { url: null, why: PAY_LINK_WHY.notConnected(facts.companyName) }
}
