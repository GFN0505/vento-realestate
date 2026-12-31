import { and, asc, eq, sql } from 'drizzle-orm'
import type { Db } from '@/db/client'

/*
 * Finance slice 12's e2e world (plan §9 "e2e"), on the `paystack` fixture, for
 * `paystack-state <orgId> …` (e2e-paystack.ts):
 *  - `connected <secretKey>`: Emeka Obi's second sale (A-08) and Bisi Lawal's sale (A-09), then
 *    Victoria Gardens connected to the fake Paystack with the spec's key (Aisha tests it, Olumide
 *    approves) and its buyers' own accounts made; then Bisi's sale is cancelled (as `cancel`), so her account
 *    stays and she has no open sale. The fake is deterministic per organization, so the API's
 *    fake verifies the same customer codes. Prints the webhook's lineage and each buyer's account.
 *  - `cancel <buyer>`: the buyer's open sales cancelled today through the ending service (the
 *    ending row, the unit freed), as if ended while a card payment was open.
 *  - `waiting <buyer> <kobo>`: a transfer to the buyer's account stored as the webhook stores it
 *    but not processed yet (the follow-up missed it): what Check for a missed transfer finds.
 *  - `stuck <buyer> <n>`: n transfers to the buyer Vento gave up checking after 8 tries
 *    (Paystack didn't answer), for the Paystack card's **Try again**.
 * The transfers' references follow the fake's grammar (`fake-tr-<kobo>-<customer code>-<n>`).
 */

type Person = { id: string; name: string; email: string }

async function memberOf(db: Db, organizationId: string, role: string): Promise<Person> {
  const schema = await import('@/db/schema')
  const [u] = await db
    .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email })
    .from(schema.members)
    .innerJoin(schema.users, eq(schema.users.id, schema.members.userId))
    .innerJoin(schema.roles, eq(schema.roles.id, schema.members.roleId))
    .where(and(eq(schema.members.organizationId, organizationId), eq(schema.roles.key, role)))
    .orderBy(asc(schema.members.createdAt))
    .limit(1)
  if (!u) throw new Error(`No ${role} in the organization`)
  return u
}

async function sell(db: Db, organizationId: string, buyer: string, unit: string, newBuyer = false) {
  const f = await import('./factories')
  const { seedContextOf, unitAndBuyer, saleInputOf } = await import('@/db/seed-subscriptions')
  const { createSubscription } = await import('@/modules/sales/subscription-create')
  const { createMemoryTransport } = await import('@/email/transports/memory')
  const { lagosIsoDate } = await import('@/lib/format')
  const { env } = await import('@/env')
  const { createStorage } = await import('@/storage')
  const grace = await memberOf(db, organizationId, 'sales')
  if (newBuyer) {
    const owner = await memberOf(db, organizationId, 'owner')
    const org = { id: organizationId, owner: owner as never }
    const b = await f.createBuyer(db, org, {
      name: buyer,
      phone: '+2348030000031',
      email: `${buyer.toLowerCase().replace(' ', '.')}@example.com`,
      country: 'NG',
    })
    await f.createKyc(db, org, b, { savedBy: grace, status: 'verified' })
  }
  const ctx = await seedContextOf(db, { organizationId, grace, storage: createStorage(env) })
  const today = lagosIsoDate(new Date())
  const seed = { buyer, project: 'Victoria Gardens Phase 2', unit, plan: '12 months' }
  const ids = await unitAndBuyer(ctx, seed.project, seed.unit, buyer)
  const sale = await saleInputOf(ctx, seed, ids, today)
  await createSubscription(
    ctx,
    sale,
    { mailer: createMemoryTransport() },
    { now: new Date(), today },
  )
}

type Account = { customerCode: string; accountNumber: string; saleIds: string[] }

/** Each buyer's own account and sales in the company, oldest sale first. */
async function accounts(db: Db, organizationId: string): Promise<Record<string, Account>> {
  const rows = await db.execute<{ name: string } & Account>(sql`
    select c.name, va.paystack_customer_code as "customerCode",
      va.account_number as "accountNumber",
      array_agg(s.id::text order by s.number) as "saleIds"
    from virtual_accounts va
    join contacts c on c.organization_id = va.organization_id and c.id = va.contact_id
    join subscriptions s on s.organization_id = va.organization_id
      and s.contact_id = va.contact_id and s.entity_id = va.entity_id
    where va.organization_id = ${organizationId} and va.status = 'active'
    group by c.name, va.paystack_customer_code, va.account_number`)
  return Object.fromEntries(rows.rows.map(({ name, ...a }) => [name, a]))
}

/** A member's service context; contextFor reads only the user's id, name and email. */
async function contextAs(db: Db, organizationId: string, role: string) {
  const { contextFor } = await import('./factories')
  type User = Parameters<typeof contextFor>[1]
  const person = (await memberOf(db, organizationId, role)) as unknown as User
  return contextFor(db, person, { id: organizationId })
}

/**
 * Cancels the buyer's open sales as Olumide (Owner) would on the sale page: nothing received, so
 * it ends at once (the ending row, the unit freed, letters voided), dated today.
 */
async function cancel(db: Db, organizationId: string, buyer: string | undefined) {
  const { endSubscriptionInput, lagosTodayIso } = await import('@vento/shared')
  const { endSubscription } = await import('@/modules/sales/ending/end')
  const owner = await contextAs(db, organizationId, 'owner')
  const open = await db.execute<{ id: string; version: number }>(sql`
    select s.id, s.version from subscriptions s
    join contacts c on c.organization_id = s.organization_id and c.id = s.contact_id
    where s.organization_id = ${organizationId} and c.name = ${buyer ?? ''}
      and s.status in ('offered', 'active')`)
  if (open.rows.length === 0) throw new Error(`${buyer} has no open sale`)
  for (const sale of open.rows) {
    const input = endSubscriptionInput.parse({
      subscriptionId: sale.id,
      expectedVersion: sale.version,
      kind: 'cancelled',
      reason: 'buyer_asked',
      note: 'The buyer asked to cancel.',
      effectiveOn: lagosTodayIso(),
      expectedReceived: '0.00',
    })
    const ended = await endSubscription(owner, input)
    if (ended.outcome !== 'ended') throw new Error(`${buyer}'s sale went for approval`)
  }
  return { ok: true }
}

async function connected(db: Db, organizationId: string, secretKey: string | undefined) {
  if (!secretKey?.startsWith('sk_test_')) throw new Error('connected needs a test key')
  const { env } = await import('@/env')
  // Only ever the fake: this state connects a company with a key typed by the spec.
  if (env.PAYSTACK_TRANSPORT !== 'fake') throw new Error('connected needs PAYSTACK_TRANSPORT=fake')
  const { preparePaystackInput } = await import('@vento/shared')
  const { createPaystack } = await import('@/integrations/paystack/transport')
  const { preparePaystack } = await import('@/modules/finance/paystack/prepare')
  const { requestConnection } = await import('@/modules/finance/paystack/request')
  const { approve, WHY } = await import('@/modules/finance/paystack/paystack.test-world')
  const { paystackJourney } = await import('./e2e-paystack-journey')
  await sell(db, organizationId, 'Emeka Obi', 'A-08')
  await sell(db, organizationId, 'Bisi Lawal', 'A-09', true)
  const [victoria] = (
    await db.execute<{ id: string; wema: string }>(sql`select e.id, a.id as wema
      from entities e join collection_accounts a on a.organization_id = e.organization_id
        and a.entity_id = e.id and a.account_number like '%6789'
      where e.organization_id = ${organizationId} and e.name = 'Victoria Gardens Dev. Ltd'`)
  ).rows
  if (!victoria) throw new Error('No Victoria Gardens with Wema')
  const aisha = await contextAs(db, organizationId, 'finance')
  const owner = await contextAs(db, organizationId, 'owner')
  const deps = { transport: createPaystack(env), liveKeys: false, webOrigin: env.WEB_ORIGIN }
  const input = preparePaystackInput.parse({
    entityId: victoria.id,
    secretKey,
    settlementAccountId: victoria.wema,
  })
  const prepared = await preparePaystack(aisha, input, deps)
  const sent = await requestConnection(aisha, { pendingId: prepared.pendingId, reason: WHY })
  if (sent.status !== 'waiting') throw new Error('Expected the connection to wait for approval')
  await approve(owner, sent.requestId)
  await paystackJourney(db, organizationId, ['sweep'])
  // Cancelled after her account was made: the account stays, and no open sale takes money.
  await cancel(db, organizationId, 'Bisi Lawal')
  const [live] = (
    await db.execute<{ account_ref: string }>(sql`select account_ref from paystack_connections
      where organization_id = ${organizationId} and entity_id = ${victoria.id}
        and status = 'live'`)
  ).rows
  if (!live) throw new Error('Victoria is not live')
  return { accountRef: live.account_ref, buyers: await accounts(db, organizationId) }
}

/** Transfers to `buyer`'s account stored as the webhook stores them, as `status`. */
async function stored(
  db: Db,
  organizationId: string,
  [buyer, kobo, n]: [string, string, number],
  status: 'received' | 'stuck',
) {
  const found = (
    await db.execute<{
      code: string
      entity_id: string
      connection_id: string
      account_ref: string
      mode: string
    }>(sql`
      select va.paystack_customer_code as code, va.entity_id, c.id as connection_id,
        c.account_ref, c.mode::text as mode
      from virtual_accounts va
      join contacts k on k.organization_id = va.organization_id and k.id = va.contact_id
      join paystack_connections c on c.organization_id = va.organization_id
        and c.id = va.connection_id
      where va.organization_id = ${organizationId} and k.name = ${buyer}
        and va.status = 'active'`)
  ).rows[0]
  if (!found) throw new Error(`${buyer} has no account`)
  const references: string[] = []
  for (let i = 1; i <= n; i += 1) {
    const reference = `fake-tr-${kobo}-${found.code}-${status}${Date.now().toString(36)}${i}`
    const payload = {
      event: 'charge.success',
      data: {
        id: 7_000_000_000 + i,
        reference,
        amount: Number(kobo),
        currency: 'NGN',
        channel: 'dedicated_nuban',
        customer: { customer_code: found.code },
        authorization: { channel: 'dedicated_nuban', sender_name: buyer.toUpperCase() },
      },
    }
    await db.transaction(async (tx) => {
      // Given up after 8 tries is a state only hours of Paystack failing reach.
      if (status === 'stuck') await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`insert into provider_events (organization_id, entity_id,
          connection_id, account_ref, provider, event, reference, mode, payload, status,
          attempts, error, received_at)
        values (${organizationId}, ${found.entity_id}, ${found.connection_id},
          ${found.account_ref}, 'paystack', 'charge.success', ${reference},
          ${found.mode}::paystack_mode, ${JSON.stringify(payload)}::jsonb,
          ${status === 'stuck' ? 'failed' : 'received'}::provider_event_status,
          ${status === 'stuck' ? 8 : 0}, ${status === 'stuck' ? 'unavailable' : null},
          now() - interval '2 minutes')`)
    })
    references.push(reference)
  }
  return { references }
}

export function paystackMoney(
  db: Db,
  organizationId: string,
  [state, a, b, c]: (string | undefined)[],
): Promise<unknown> | null {
  if (state === 'connected') return connected(db, organizationId, a)
  if (state === 'cancel') return cancel(db, organizationId, a)
  if (state === 'waiting') return stored(db, organizationId, [a ?? '', b ?? '0', 1], 'received')
  if (state === 'stuck') {
    return stored(db, organizationId, [a ?? '', b ?? '0', Number(c ?? 1)], 'stuck')
  }
  return null
}
