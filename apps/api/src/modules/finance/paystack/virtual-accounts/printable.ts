import type { FeatureKey } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { env } from '@/env'
import { availabilityForOrganization } from '@/platform/snapshot'

// Whether a buyer's virtual account may be printed (plan §2 rule 13; decision 0088). A document
// shows it only while it can receive money: the sale is in naira, the account is active, the
// company's connection is live and on the account's Paystack account (same lineage), and, where
// live keys are allowed (production), the connection is in live mode, so a test account never
// reaches a buyer. And only while the organization has `finance.paystack` (plan §1): turning it
// off hides buyers' accounts on every new document; issued ones keep what they printed. One
// indexed read for any number of buyers (a reminder batch makes one), and the feature is read
// once a call, only when there is an account to print.

export type PrintableAccount = { bankName: string; accountName: string; accountNumber: string }

/** A request's availability (`ctx.features`), when the caller has one. */
export type FeatureCheck = { has(key: FeatureKey): boolean }

export type PrintableOptions = {
  liveKeys?: boolean
  /**
   * The request's availability, the snapshot the paystack router gates on. Without it (jobs,
   * reminders) it is read fresh, once a call.
   */
  features?: FeatureCheck
}

/** Where live keys are allowed (production only, decision 0087), only live mode prints. */
export const liveKeysOn = () => env.PAYSTACK_LIVE_KEYS === 'on'

/** "<entityId>:<contactId>": the map key of `printableVirtualAccounts`. */
export const buyerKey = (entityId: string, contactId: string) => `${entityId}:${contactId}`

/**
 * The printable virtual accounts of these buyers, by `buyerKey`. Pass only naira sales' buyers:
 * the caller knows the sale's currency.
 */
export async function printableVirtualAccounts(
  db: DbOrTx,
  organizationId: string,
  buyers: readonly { entityId: string; contactId: string }[],
  o: PrintableOptions = {},
): Promise<Map<string, PrintableAccount>> {
  if (buyers.length === 0) return new Map()
  const liveOnly = o.liveKeys ?? liveKeysOn()
  const contacts = [...new Set(buyers.map((b) => b.contactId))]
  const result = await db.execute<{
    entity_id: string
    contact_id: string
    bank_name: string
    account_name: string
    account_number: string
  }>(sql`
    select va.entity_id, va.contact_id, va.bank_name, va.account_name, va.account_number
    from virtual_accounts va
    join paystack_connections made on made.organization_id = va.organization_id
      and made.id = va.connection_id
    join paystack_connections live on live.organization_id = va.organization_id
      and live.entity_id = va.entity_id and live.status = 'live'
    where va.organization_id = ${organizationId} and va.status = 'active'
      and va.contact_id in (${sql.join(
        contacts.map((c) => sql`${c}::uuid`),
        sql`, `,
      )})
      and live.account_ref = made.account_ref
      ${liveOnly ? sql`and live.mode = 'live'` : sql``}`)
  if (result.rows.length === 0) return new Map()
  // The availability the paystack router gates on (decision 0015): the request's own, or read
  // fresh for documents and reminders made outside a request.
  const features = o.features ?? (await availabilityForOrganization(db, organizationId))
  if (!features.has('finance.paystack')) {
    return new Map()
  }
  const wanted = new Set(buyers.map((b) => buyerKey(b.entityId, b.contactId)))
  const out = new Map<string, PrintableAccount>()
  for (const r of result.rows) {
    const key = buyerKey(r.entity_id, r.contact_id)
    if (!wanted.has(key)) continue
    out.set(key, {
      bankName: r.bank_name,
      accountName: r.account_name,
      accountNumber: r.account_number,
    })
  }
  return out
}

/** One sale's buyer: its printable account, or null (never for a foreign-currency sale). */
export async function printableVirtualAccount(
  db: DbOrTx,
  organizationId: string,
  sale: { entityId: string; contactId: string; currency: string },
  o: PrintableOptions = {},
): Promise<PrintableAccount | null> {
  if (sale.currency !== 'NGN') return null
  const found = await printableVirtualAccounts(db, organizationId, [sale], o)
  return found.get(buyerKey(sale.entityId, sale.contactId)) ?? null
}
