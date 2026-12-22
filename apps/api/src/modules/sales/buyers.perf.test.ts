import { listBuyersInput, listContactsInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { logger } from '@/lib/logger'
import { findMatches } from '@/modules/contacts/contact-match'
import { withRollback } from '@/test/db'
import { contextFor, createOrganization } from '@/test/factories'
import { listBuyers } from './buyers-read'
import { listContacts } from './contacts-read'

// Plan §11 (performance skill): the Buyers list, the Contacts list and the duplicate check stay
// within the 200 ms p95 budget at 5,000 contacts. The plans are logged at info level:
// `TEST_LOG_LEVEL=info pnpm --filter @vento/api exec vitest run buyers.perf`.

const CONTACTS = 5_000
const RUNS = 20
const BUDGET_MS = 200

async function p95(run: () => Promise<unknown>): Promise<number> {
  const times: number[] = []
  for (let i = 0; i < RUNS; i++) {
    const started = performance.now()
    await run()
    times.push(performance.now() - started)
  }
  times.sort((a, b) => a - b)
  return times[Math.ceil(RUNS * 0.95) - 1] ?? Number.POSITIVE_INFINITY
}

async function explain(tx: DbOrTx, query: ReturnType<typeof sql>) {
  const { rows } = await tx.execute<{ 'QUERY PLAN': string }>(
    sql`explain (analyze, buffers off) ${query}`,
  )
  return rows.map((r) => r['QUERY PLAN']).join('\n')
}

describe('buyers at 5,000 contacts', { timeout: 60_000 }, () => {
  it('lists, searches and matches within 200 ms at p95', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await tx.execute(sql`
        insert into contacts (organization_id, kind, name, phone, email, country, roles, created_by_user_id)
        select ${org.id}::uuid, 'individual', 'Buyer ' || g, '+44770' || lpad(g::text, 7, '0'),
          'buyer' || g || '@example.com', case when g % 3 = 0 then 'NG' else 'GB' end,
          array['buyer']::contact_role[], ${org.owner.id}::uuid
        from generate_series(1, ${CONTACTS}) g`)
      await tx.execute(sql`
        insert into buyer_profiles (organization_id, contact_id, created_by_user_id)
        select organization_id, id, created_by_user_id from contacts where organization_id = ${org.id}`)
      await tx.execute(sql`
        insert into buyer_kyc (organization_id, contact_id)
        select organization_id, contact_id from buyer_profiles where organization_id = ${org.id}`)
      await tx.execute(sql`analyze contacts`)
      await tx.execute(sql`analyze buyer_profiles`)
      await tx.execute(sql`analyze buyer_kyc`)
      const ctx = await contextFor(tx, org.owner, org)
      const timings = {
        buyersByName: await p95(() => listBuyers(ctx, listBuyersInput.parse({ pageSize: 50 }))),
        buyersBySince: await p95(() =>
          listBuyers(ctx, listBuyersInput.parse({ pageSize: 50, sort: 'since', dir: 'desc' })),
        ),
        buyersSearch: await p95(() => listBuyers(ctx, listBuyersInput.parse({ q: 'buyer 49' }))),
        buyersPending: await p95(() => listBuyers(ctx, listBuyersInput.parse({ kyc: 'pending' }))),
        contacts: await p95(() => listContacts(ctx, listContactsInput.parse({ pageSize: 50 }))),
        match: await p95(() =>
          findMatches(tx, ctx, { phone: '+447700004999', email: 'buyer17@example.com' }),
        ),
      }
      logger.info('buyers perf p95 ms', timings)
      logger.info('match plan', {
        plan: await explain(
          tx,
          sql`select id from contacts where organization_id = ${org.id} and (phone_key = '447700004999' or lower(email) = 'buyer17@example.com') limit 5`,
        ),
      })
      for (const [name, ms] of Object.entries(timings)) {
        expect({ name, withinBudget: ms <= BUDGET_MS }).toEqual({ name, withinBudget: true })
      }
    }))
})
