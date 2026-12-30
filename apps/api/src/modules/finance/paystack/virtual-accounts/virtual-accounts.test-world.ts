import { preparePaystackInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { createFakeTransport } from '@/integrations/paystack/fake'
import type { DedicatedAccount, PaystackTransport } from '@/integrations/paystack/gateway'
import { paystackOk } from '@/integrations/paystack/scripted'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { contextFor, createBuyer, createKyc } from '@/test/factories'
import { approve, depsOf, KEY, WHY } from '../paystack.test-world'
import { preparePaystack } from '../prepare'
import { requestConnection } from '../request'
import { seedNeeded } from './needed'
import { type RunnerOptions, runVirtualAccounts } from './runner'

// Finance slice 11 PR 3's world (plan §9 "Virtual accounts"): the receipts world (Victoria
// Gardens Dev. Ltd with Wema ··6789 on letters, Parkview with Access, Adaeze and Chidi as buyers,
// Tunde Ola in Finance) with the default rules, so Tunde tests a key and the Owner approves it.
// Paystack is the fake (deterministic, per organization) unless a test passes a scripted one.
// No test reaches Paystack.

export const noSleep = async () => {}

/** A DVA as Paystack answers one. */
export function dvaOf(n: string, o: Partial<DedicatedAccount> = {}): DedicatedAccount {
  return {
    id: `70${n}`,
    accountNumber: `99300007${n.padStart(2, '0').slice(-2)}`,
    accountName: 'VICTORIA GARDENS/ADAEZE OKONKWO',
    bankName: 'Wema Bank',
    bankSlug: 'wema-bank',
    active: true,
    customerCode: `CUS_${n}`,
    ...o,
  }
}

export const customerOk = (n: string) =>
  paystackOk({ id: `10${n}`, code: `CUS_${n}`, email: `buyer${n}@example.com` })

export async function vaWorld(tx: DbOrTx) {
  const w = await receiptsWorld(tx)
  await seedDefaultRules(tx, w.org.id, w.org.ownerMemberId)
  const fake = createFakeTransport()
  const ctx = {
    tunde: await contextFor(tx, w.tunde.user, w.org),
    owner: await contextFor(tx, w.org.owner, w.org),
  }
  /** Tunde tests `key` on `entityId` (Victoria), sends it, the Owner approves: live. */
  const connect = async (
    o: { key?: string; entityId?: string; account?: string; transport?: PaystackTransport } = {},
  ) => {
    const input = preparePaystackInput.parse({
      entityId: o.entityId ?? w.victoria.id,
      secretKey: o.key ?? KEY,
      settlementAccountId: o.account ?? w.wema,
    })
    const prepared = await preparePaystack(ctx.tunde, input, depsOf(o.transport ?? fake))
    const sent = await requestConnection(ctx.tunde, { pendingId: prepared.pendingId, reason: WHY })
    if (sent.status !== 'waiting') throw new Error('expected a waiting request')
    await approve(ctx.owner, sent.requestId)
    return prepared.pendingId
  }
  /** A buyer with verified KYC; `phone: null` or `email: null` leaves it off. */
  const buyer = async (name: string, o: { email?: string | null; phone?: string | null } = {}) => {
    const slug = name.toLowerCase().replace(/[^a-z]+/g, '.')
    const b = await createBuyer(tx, w.org, {
      name,
      email: o.email === undefined ? `${slug}@example.com` : o.email,
      phone: o.phone ?? '+2348030000001',
      country: 'NG',
    })
    // A buyer keeps a phone (contacts_buyer_identity), so "no phone" is one Paystack can't take.
    if (o.phone === null) {
      await tx.execute(sql`update contacts set phone = '12' where id = ${b.id}`)
    }
    await createKyc(tx, w.org, b, { savedBy: w.grace.user, status: 'verified' })
    return b
  }
  /** Runs Victoria's buyers' accounts once with `transport` (the fake by default). */
  const run = (o: Partial<RunnerOptions> & { entityId?: string } = {}) =>
    runVirtualAccounts(tx, w.org.id, o.entityId ?? w.victoria.id, {
      transport: fake,
      sleep: noSleep,
      ...o,
    })
  const seed = () => seedNeeded(tx, w.org.id)
  /** An offered naira sale of `unit` (A-02, A-03 at ₦85m; C-01, C-02 at ₦98m) to `contactId`. */
  const sell = (unit: string, contactId: string, o: Parameters<typeof w.offer>[2] = {}) =>
    w.offer(unit, contactId, {
      listPrice: unit.startsWith('C-') ? '98000000.00' : '85000000.00',
      ...o,
    })
  /**
   * An open naira sale in the company for each contact without one, so a row queued straight
   * into the table passes the runner's open-sale check. The first is a real offer (A-02); the
   * rest are copies of it (test-only, triggers off for the copy, the table's checks still hold),
   * each for its own contact, number and (unchecked) unit.
   */
  const openSales = async (contactIds: readonly string[], entityId = w.victoria.id) => {
    const missing: string[] = []
    for (const id of contactIds) {
      const r = await tx.execute<{ open: boolean }>(sql`select exists (select 1 from subscriptions
        where organization_id = ${w.org.id} and entity_id = ${entityId} and contact_id = ${id}
          and status in ('offered', 'active') and currency = 'NGN') as open`)
      if (!r.rows[0]?.open) missing.push(id)
    }
    if (missing.length === 0) return
    const found = await tx.execute<{ id: string }>(sql`select id from subscriptions
      where organization_id = ${w.org.id} and currency = 'NGN'
        and status in ('offered', 'active') order by created_at limit 1`)
    let template = found.rows[0]?.id
    if (!template) {
      const first = entityId === w.victoria.id ? missing.shift() : undefined
      template = await sell('A-02', first ?? w.adaeze.id)
    }
    if (missing.length === 0) return
    const cols = await tx.execute<{ column_name: string }>(sql`
      select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'subscriptions' and is_generated = 'NEVER'
      order by ordinal_position`)
    const names = cols.rows.map((c) => `"${c.column_name}"`)
    await tx.execute(sql`set local session_replication_role = replica`)
    try {
      await tx.execute(sql`
        insert into subscriptions (${sql.raw(names.join(', '))})
        select ${sql.raw(names.map((n) => `r.${n}`).join(', '))}
        from subscriptions s
        cross join unnest(${`{${missing.join(',')}}`}::uuid[]) with ordinality as m(contact_id, k)
        cross join lateral jsonb_populate_record(null::subscriptions, to_jsonb(s) ||
          jsonb_build_object('id', uuidv7(), 'contact_id', m.contact_id,
            'entity_id', ${entityId}::uuid, 'unit_id', gen_random_uuid(),
            'number', (select max(number) from subscriptions
              where organization_id = ${w.org.id}) + m.k)) r
        where s.organization_id = ${w.org.id} and s.id = ${template}`)
    } finally {
      await tx.execute(sql`set local session_replication_role = origin`)
    }
  }
  return { ...w, fake, ctx, connect, buyer, run, seed, sell, openSales }
}
export type VaWorld = Awaited<ReturnType<typeof vaWorld>>

export type StoredVa = {
  id: string
  contact_id: string
  entity_id: string
  connection_id: string
  status: string
  failure: string | null
  provider_message: string | null
  paystack_customer_code: string | null
  paystack_account_id: string | null
  account_number: string | null
  bank_name: string | null
  attempts: number
  throttles: number
  next_attempt_at: string
  lease_token: string | null
  retired_reason: string | null
}

/** The organization's virtual accounts as stored, oldest first. */
export async function vasOf(tx: DbOrTx, organizationId: string): Promise<StoredVa[]> {
  const result = await tx.execute<StoredVa>(sql`
    select id, contact_id, entity_id, connection_id, status::text as status,
      failure::text as failure, provider_message, paystack_customer_code, paystack_account_id,
      account_number, bank_name, attempts, throttles, next_attempt_at::text as next_attempt_at,
      lease_token, retired_reason
    from virtual_accounts where organization_id = ${organizationId}
    order by created_at, id`)
  return result.rows
}

/** The one row of `contactId`, current. */
export async function vaOf(tx: DbOrTx, organizationId: string, contactId: string) {
  const rows = await vasOf(tx, organizationId)
  return rows.filter((r) => r.contact_id === contactId && r.status !== 'retired').at(-1)
}
