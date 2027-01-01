import { and, eq, sql } from 'drizzle-orm'
import type { Db } from '@/db/client'
import type { Storage } from '@/storage'

/*
 * The Paystack e2e world (Finance slice 11), on top of the `receipts` fixture:
 *  - Victoria Gardens Dev. Ltd (Wema ··6789, Zenith ··5670): five buyers with open naira sales: Adaeze Okonkwo,
 *    Emeka Obi, Funke Adeyemi, Yemi Alade, and Halima Sani whose phone Paystack can't take.
 *  - Parkview Residences SPV Ltd (Access NGN): only Chidi's pound sale.
 *  - Lekki Pearl Estates Ltd (Zenith): Tunde Bakare and Kelechi Nwosu.
 *  - Ikoyi Crest Ltd: no bank account.
 * Nothing is connected: the specs connect through the screens, so the API's fake Paystack holds
 * the customers and accounts.
 */

type Person = { id: string; name: string; email: string }

export async function paystackWorld(
  db: Db,
  input: { organizationId: string; grace: Person; owner: Person; storage: Storage },
) {
  const org = { id: input.organizationId, owner: input.owner as never }
  const f = await import('./factories')
  const { seedContextOf, unitAndBuyer, saleInputOf } = await import('@/db/seed-subscriptions')
  const { createSubscription } = await import('@/modules/sales/subscription-create')
  const { createMemoryTransport } = await import('@/email/transports/memory')
  const { lagosIsoDate } = await import('@/lib/format')
  const ctx = await seedContextOf(db, input)
  const today = lagosIsoDate(new Date())
  const names = ['Emeka Obi', 'Funke Adeyemi', 'Yemi Alade', 'Halima Sani']
  for (const [i, name] of names.entries()) {
    const buyer = await f.createBuyer(db, org, {
      name,
      phone: `+23480300000${10 + i}`,
      email: `${name.toLowerCase().replace(' ', '.')}@example.com`,
      country: 'NG',
    })
    await f.createKyc(db, org, buyer, { savedBy: input.grace, status: 'verified' })
    const seed = {
      buyer: name,
      project: 'Victoria Gardens Phase 2',
      unit: `A-0${i + 2}`,
      plan: '12 months',
    }
    const ids = await unitAndBuyer(ctx, seed.project, seed.unit, name)
    const sale = await saleInputOf(ctx, seed, ids, today)
    await createSubscription(
      ctx,
      sale,
      { mailer: createMemoryTransport() },
      { now: new Date(), today },
    )
  }
  // A buyer keeps a phone (contacts_buyer_identity), so "no phone" is one Paystack can't take.
  await db.execute(sql`update contacts set phone = '12'
    where organization_id = ${org.id} and name = 'Halima Sani'`)
  // A second naira account to change the settlement to.
  const { bankAccount } = await import('@/modules/ledger/ledger.test-world')
  const [victoria] = (
    await db.execute<{ id: string }>(sql`select id from entities
      where organization_id = ${org.id} and name = 'Victoria Gardens Dev. Ltd'`)
  ).rows
  if (!victoria) throw new Error('No Victoria Gardens')
  // bankAccount reads only the organization's id and owner.
  await bankAccount(db, org as unknown as Parameters<typeof bankAccount>[1], victoria.id, {
    bankName: 'Zenith Bank',
    number: '2012345670',
  })
  const ikoyi = await f.createEntity(db, org, { name: 'Ikoyi Crest Ltd', type: 'spv' })
  const sales = await db.execute<{ id: string; name: string }>(sql`
    select s.id, c.name from subscriptions s
    join contacts c on c.organization_id = s.organization_id and c.id = s.contact_id
    where s.organization_id = ${org.id}`)
  return {
    ikoyi: { id: ikoyi.id, name: ikoyi.name },
    sales: Object.fromEntries(sales.rows.map((r) => [r.name, r.id])),
  }
}

/**
 * States the screens can't reach by clicking with the fake, set on the organization's rows:
 *  - `flag <entityId> <key_rejected|refusing>`: Paystack stopped the live connection's run.
 *  - `crowd <entityId> <n> <failed|pending>`: n more buyers on the live connection, without
 *    sales: `failed` as "Paystack didn't answer", `pending` due next year.
 *  - `no-rule`: removes the *Connect or change Paystack* approval rule.
 *  - `new-sale`, `sweep`, `documents <subscriptionId>`: the journey's off-screen steps
 *    (e2e-paystack-journey.ts).
 *  - `connected <key>`, `cancel <buyer>`, `waiting <buyer> <kobo>`, `stuck <buyer> <kobo> <n>`: Finance slice 12's
 *    world, Victoria Gardens connected and its buyers' transfers (e2e-paystack-money.ts).
 *  - `started` (before `connected`), `foreign <cents>`: Finance slice 13's world, Victoria's books
 *    started at last month's end and a dollar payment in the queue (e2e-paystack-settlements.ts).
 *  - `statements <matching|bare>`, `statement-receipt <unit> <naira> <reference>`: Finance
 *    slice 14's world, Victoria's books started and money already in Wema ··6789 for a statement
 *    to link to (e2e-statements.ts).
 *  - `notices`: three ways to get paid B4's world, two buyers' "I've sent it" on Victoria Gardens,
 *    one waiting over 3 days (e2e-transfer-notices.ts).
 */
export async function paystackState(
  db: Db,
  organizationId: string,
  [state, entityId, arg, arg2]: (string | undefined)[],
) {
  const { paystackJourney } = await import('./e2e-paystack-journey')
  const journey = paystackJourney(db, organizationId, [state, entityId])
  if (journey) return journey
  const { paystackMoney } = await import('./e2e-paystack-money')
  const money = paystackMoney(db, organizationId, [state, entityId, arg, arg2])
  if (money) return money
  const { paystackSettlements } = await import('./e2e-paystack-settlements')
  const settlements = paystackSettlements(db, organizationId, [state, entityId])
  if (settlements) return settlements
  const { statementsState } = await import('./e2e-statements')
  const statements = statementsState(db, organizationId, [state, entityId, arg, arg2])
  if (statements) return statements
  if (state === 'notices') {
    const { transferNoticesState } = await import('./e2e-transfer-notices')
    return transferNoticesState(db, organizationId)
  }
  const schema = await import('@/db/schema')
  if (state === 'no-rule') {
    await db
      .delete(schema.approvalRules)
      .where(
        and(
          eq(schema.approvalRules.organizationId, organizationId),
          eq(schema.approvalRules.actionKey, 'finance.paystack.connect'),
        ),
      )
    return { ok: true }
  }
  if (!entityId) throw new Error('paystack-state needs a company')
  const live = await db.execute<{ id: string }>(sql`select id from paystack_connections
    where organization_id = ${organizationId} and entity_id = ${entityId} and status = 'live'`)
  const connectionId = live.rows[0]?.id
  if (!connectionId) throw new Error('The company has no live connection')
  if (state === 'flag') {
    const { keyRefusedFlagMessage, refusingFlagMessage } = await import('@vento/shared')
    const message =
      arg === 'key_rejected'
        ? keyRefusedFlagMessage('3 Jan 2027')
        : refusingFlagMessage('Customer is blacklisted')
    await db.execute(sql`update paystack_connections
      set flag = ${arg}, flag_message = ${message}, flagged_at = now()
      where organization_id = ${organizationId} and id = ${connectionId}`)
    return { message }
  }
  if (state === 'crowd') {
    const f = await import('./factories')
    const [owner] = await db
      .select({ id: schema.users.id })
      .from(schema.members)
      .innerJoin(schema.users, eq(schema.users.id, schema.members.userId))
      .innerJoin(schema.roles, eq(schema.roles.id, schema.members.roleId))
      .where(and(eq(schema.members.organizationId, organizationId), eq(schema.roles.key, 'owner')))
      .limit(1)
    if (!owner) throw new Error('No owner')
    const org = { id: organizationId, owner: owner as never }
    for (let i = 1; i <= Number(arg); i += 1) {
      const n = String(i).padStart(2, '0')
      const buyer = await f.createBuyer(db, org, {
        name: `Zed ${arg2} ${n}`,
        phone: `+23480400${arg2 === 'failed' ? 1 : 2}00${n}`,
        email: `zed.${arg2}.${n}@example.com`,
        country: 'NG',
      })
      await db.execute(sql`insert into virtual_accounts
        (organization_id, entity_id, contact_id, connection_id)
        values (${organizationId}, ${entityId}, ${buyer.id}, ${connectionId})`)
      await db.execute(
        arg2 === 'failed'
          ? sql`update virtual_accounts set status = 'failed', failure = 'provider_error'
              where organization_id = ${organizationId} and contact_id = ${buyer.id}`
          : sql`update virtual_accounts set next_attempt_at = now() + interval '1 year'
              where organization_id = ${organizationId} and contact_id = ${buyer.id}`,
      )
    }
    return { ok: true }
  }
  throw new Error(`Unknown paystack state "${state}"`)
}
