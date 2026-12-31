import { lagosTodayIso, monthEndBefore, setOpeningLineInput } from '@vento/shared'
import { and, asc, eq, sql } from 'drizzle-orm'
import type { Db } from '@/db/client'
import type { PaystackTransport, VerifiedTransaction } from '@/integrations/paystack/gateway'

/*
 * Finance slice 13's e2e world (plan §9 "e2e"), on the `paystack` fixture, for
 * `paystack-state <orgId> …` (e2e-paystack.ts), before and after slice 12's `connected`:
 *  - `started`: Victoria Gardens' books started at last month's end, through the real services
 *    (one opening balance typed, the rest on equity, sent by Aisha, approved by Olumide, the
 *    catch-up run), so this month is the one Month locking checks and Paystack's money posts.
 *    Run it before `connected`: the chart is ready first, so the gateway gets its 1180 child.
 *  - `foreign <cents>`: a US dollar payment into an account no buyer has, settled as the webhook
 *    would (Verify answers it in dollars), so it waits in Unmatched money in as *Not in naira*.
 *    The fake's Verify only speaks naira, so this process answers that one reference itself.
 * Everything else (payments, settlements, matching) goes through the API's own fake Paystack.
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

async function victoriaOf(db: Db, organizationId: string): Promise<string> {
  const r = await db.execute<{ id: string }>(sql`select id from entities
    where organization_id = ${organizationId} and name = 'Victoria Gardens Dev. Ltd'`)
  const id = r.rows[0]?.id
  if (!id) throw new Error('No Victoria Gardens')
  return id
}

async function started(db: Db, organizationId: string) {
  const { seedContextOf } = await import('@/db/seed-subscriptions')
  const { createStorage } = await import('@/storage')
  const { env } = await import('@/env')
  const { decide } = await import('@/approvals/engine')
  const { approvalPlugins } = await import('@/approvals/registry')
  const { actorOf } = await import('@/access/context')
  const { ensureLedgerReady } = await import('@/modules/ledger/chart-setup')
  const { getBooks, updateBooks } = await import('@/modules/ledger/books-settings')
  const { getOpenings, setOpeningLine, balanceWithEquity } = await import(
    '@/modules/ledger/openings/draft'
  )
  const { sendOpenings } = await import('@/modules/ledger/openings/send')
  const { runCatchUp } = await import('@/modules/ledger/catch-up/run')
  const { ledgerAccounts } = await import('@/db/schema')
  const storage = createStorage(env)
  const aisha = await seedContextOf(db, {
    organizationId,
    grace: await memberOf(db, organizationId, 'finance'),
    storage,
  })
  const owner = await seedContextOf(db, {
    organizationId,
    grace: await memberOf(db, organizationId, 'owner'),
    storage,
  })
  await db.transaction((tx) => ensureLedgerReady(tx, { organizationId, ...actorOf(owner) }))
  const entityId = await victoriaOf(db, organizationId)
  const startOn = monthEndBefore(lagosTodayIso())
  const books = await getBooks(owner, entityId)
  await updateBooks(owner, { entityId, version: books.version, ledgerStartOn: startOn })
  const [cash] = await db
    .select({ id: ledgerAccounts.id })
    .from(ledgerAccounts)
    .where(and(eq(ledgerAccounts.organizationId, organizationId), eq(ledgerAccounts.code, '1240')))
  if (!cash) throw new Error('No account 1240')
  const round = await getOpenings(aisha, entityId)
  await setOpeningLine(
    aisha,
    setOpeningLineInput.parse({
      entityId,
      version: round.version,
      line: { accountId: cash.id, side: 'debit', amount: '150000000.00' },
    }),
  )
  const typed = await getOpenings(aisha, entityId)
  await balanceWithEquity(aisha, { entityId, version: typed.version })
  const balanced = await getOpenings(aisha, entityId)
  const sent = await sendOpenings(aisha, {
    entityId,
    version: balanced.version,
    note: 'From the old books',
  })
  const requestId = sent.round.sent?.requestId
  if (!requestId) throw new Error('The opening balances were not sent for approval')
  await decide(owner, { requestId, decision: 'approve' }, approvalPlugins())
  const caught = await runCatchUp(db, organizationId, entityId)
  if (caught.outcome === 'stopped') throw new Error('The catch-up stopped')
  return { startOn }
}

async function foreign(db: Db, organizationId: string, cents: string | undefined) {
  if (!cents || !/^\d+$/.test(cents)) throw new Error('foreign needs an amount in cents')
  const { env } = await import('@/env')
  if (env.PAYSTACK_TRANSPORT !== 'fake') throw new Error('foreign needs PAYSTACK_TRANSPORT=fake')
  const { createPaystack } = await import('@/integrations/paystack/transport')
  const { paystackOk } = await import('@/integrations/paystack/scripted')
  const { settleReference } = await import('@/modules/finance/paystack/money/settle')
  const entityId = await victoriaOf(db, organizationId)
  const live = (
    await db.execute<{ account_ref: string; mode: 'test' | 'live' }>(sql`
      select account_ref, mode::text as mode from paystack_connections
      where organization_id = ${organizationId} and entity_id = ${entityId} and status = 'live'`)
  ).rows[0]
  if (!live) throw new Error('Victoria is not connected')
  const reference = `fake-usd-${cents}-${Date.now().toString(36)}`
  const answer: VerifiedTransaction = {
    id: String(8_000_000_000 + (Date.now() % 1_000_000)),
    reference,
    status: 'success',
    domain: live.mode,
    amountKobo: cents,
    requestedAmountKobo: cents,
    feesKobo: null,
    currency: 'USD',
    paidAt: new Date().toISOString(),
    channel: 'card',
    customerCode: 'CUS_000000000002',
    receiverAccountNumber: null,
    senderName: 'JOHN MILLER',
    narration: null,
    metadata: null,
  }
  // The fake, but Verify answers this one reference in dollars.
  const fake = createPaystack(env)
  const transport: PaystackTransport = {
    kind: 'fake',
    bind: (key, scope) => {
      const g = fake.bind(key, scope)
      return {
        ...g,
        verifyTransaction: async (ref: string) =>
          ref === reference ? paystackOk(answer) : g.verifyTransaction(ref),
      }
    },
  }
  const out = await settleReference(
    { db, transport, liveKeys: false },
    { organizationId, entityId, accountRef: live.account_ref, mode: live.mode, reference },
  )
  if (out.kind !== 'queued') throw new Error(`Expected the dollars queued, got ${out.kind}`)
  return { reference, unmatchedId: out.unmatchedId }
}

export function paystackSettlements(
  db: Db,
  organizationId: string,
  [state, a]: (string | undefined)[],
): Promise<unknown> | null {
  if (state === 'started') return started(db, organizationId)
  if (state === 'foreign') return foreign(db, organizationId, a)
  return null
}
