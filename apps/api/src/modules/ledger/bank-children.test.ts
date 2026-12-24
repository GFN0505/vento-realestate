import { and, asc, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { ledgerAccounts } from '@/db/schema'
import { withRollback } from '@/test/db'
import { archiveEntityRow, createEntity, createOrganization, ledgerReady } from '@/test/factories'
import { bankAccount } from './ledger.test-world'

// Bank children at their edges (plan §9, "Chart service and setup"): the 80-character name, the
// hundredth child's three-digit code, foreign currencies sharing 1150, and a closed company.

const children = (tx: Parameters<typeof ledgerReady>[0], orgId: string) =>
  tx
    .select()
    .from(ledgerAccounts)
    .where(and(eq(ledgerAccounts.organizationId, orgId), sql`collection_account_id is not null`))
    .orderBy(asc(ledgerAccounts.code))

describe('bank children', () => {
  it('cuts a long bank name so the account name fits 80 characters, keeping the number’s tail', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const company = await createEntity(tx, org)
      await bankAccount(tx, org, company.id, { bankName: 'B'.repeat(80), number: '0123456789' })
      await ledgerReady(tx, org)
      const [child] = await children(tx, org.id)
      expect(child?.name).toHaveLength(80)
      expect(child?.name.endsWith(' ··6789')).toBe(true)
    }))

  it('uses three digits from the hundredth child, and two before', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const company = await createEntity(tx, org)
      for (let n = 1; n <= 100; n++)
        await bankAccount(tx, org, company.id, { number: String(1000000000 + n) })
      await ledgerReady(tx, org)
      const codes = (await children(tx, org.id)).map((c) => c.code)
      expect(codes).toHaveLength(100)
      expect(codes).toContain('1100-99')
      expect(codes).toContain('1100-100')
      expect(codes).not.toContain('1100-0100')
    }))

  it('numbers every foreign currency under 1150 in order, revalued, in its own currency', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const company = await createEntity(tx, org)
      const usd = await bankAccount(tx, org, company.id, { currency: 'USD', number: 'US0001' })
      const eur = await bankAccount(tx, org, company.id, { currency: 'EUR', number: 'DE0002' })
      await ledgerReady(tx, org)
      const rows = (await children(tx, org.id)).map((c) => [
        c.code,
        c.currency,
        c.revalues,
        c.collectionAccountId,
      ])
      expect(rows).toEqual([
        ['1150-01', 'USD', true, usd],
        ['1150-02', 'EUR', true, eur],
      ])
    }))

  it('gives no account to a bank account of a company that is closed', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const open = await createEntity(tx, org, { name: 'Open Homes Ltd' })
      const closed = await createEntity(tx, org, { name: 'Closed Homes Ltd' })
      await bankAccount(tx, org, open.id)
      await ledgerReady(tx, org)
      await bankAccount(tx, org, closed.id, { number: '5555555555' })
      await archiveEntityRow(tx, closed)
      await ledgerReady(tx, org)
      expect(await children(tx, org.id)).toHaveLength(1)
    }))
})
