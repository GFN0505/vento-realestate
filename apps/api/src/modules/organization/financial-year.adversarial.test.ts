import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createEntity, createOrganization, ledgerReady, startBooks } from '@/test/factories'
import { clientAs } from '@/test/router-client'

// Finance slice 4 owner Q1, the edges: another organization's started books don't fix my year,
// opening balances only sent don't, and archiving a started company doesn't unfix it.

const TIMEOUT = { timeout: 120_000 }

describe('who fixes the financial year', TIMEOUT, () => {
  it('ignores another organization’s started books', () =>
    withRollback(async (tx) => {
      const theirs = await createOrganization(tx)
      const company = await createEntity(tx, theirs)
      await startBooks(tx, theirs, company.id, { startOn: '2026-11-30' })
      const mine = await createOrganization(tx)
      const out = await clientAs(tx, mine.owner).client.organization.update({
        financialYearStartMonth: 4,
      })
      expect(out.financialYearStartMonth).toBe(4)
    }))

  it('still moves while opening balances are only waiting for approval', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const company = await createEntity(tx, org)
      await ledgerReady(tx, org)
      await tx.execute(sql`
        insert into books_settings (organization_id, entity_id, ledger_start_on, opening_sent_at)
        values (${org.id}, ${company.id}, '2026-11-30', now())
        on conflict (organization_id, entity_id)
        do update set ledger_start_on = '2026-11-30', opening_sent_at = now()`)
      const out = await clientAs(tx, org.owner).client.organization.update({
        financialYearStartMonth: 4,
      })
      expect(out.financialYearStartMonth).toBe(4)
    }))

  it('stays fixed after the only started company is archived', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const company = await createEntity(tx, org)
      await startBooks(tx, org, company.id, { startOn: '2026-11-30' })
      await tx.execute(sql`update entities set status = 'archived', archived_at = now()
        where id = ${company.id}`)
      await expect(
        clientAs(tx, org.owner).client.organization.update({ financialYearStartMonth: 4 }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'financial_year_fixed' } })
    }))
})
