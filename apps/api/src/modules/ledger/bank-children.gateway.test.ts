import { and, asc, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { ledgerAccounts } from '@/db/schema'
import { withRollback } from '@/test/db'
import {
  createEntity,
  createGatewayAccount,
  createOrganization,
  ledgerReady,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { bankAccount } from './ledger.test-world'

// Finance slice 11 (plan §2 rule 14, §9; decision 0061): a Paystack gateway's own ledger account
// sits under Paystack clearing (1180), is a control account named for the gateway, and the chart
// labels it by that name, never "undefined" or a number's tail.

const childrenOf = (tx: Parameters<typeof ledgerReady>[0], orgId: string) =>
  tx
    .select()
    .from(ledgerAccounts)
    .where(and(eq(ledgerAccounts.organizationId, orgId), sql`collection_account_id is not null`))
    .orderBy(asc(ledgerAccounts.code))

describe('a gateway’s ledger account', () => {
  it('sits under 1180 as a control account with the gateway’s name; banks stay under 1100', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const company = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
      const wema = await bankAccount(tx, org, company.id)
      const gw = await createGatewayAccount(tx, {
        organizationId: org.id,
        entityId: company.id,
        companyName: 'Victoria Gardens Dev. Ltd',
        createdByUserId: org.owner.id,
      })
      await ledgerReady(tx, org)
      const children = await childrenOf(tx, org.id)
      const clearing = (
        await tx.execute<{ id: string }>(sql`select a.id from ledger_accounts a
          join ledger_posting_roles r on r.organization_id = a.organization_id
            and r.account_id = a.id
          where a.organization_id = ${org.id} and r.role = 'paystack_clearing'`)
      ).rows[0]?.id
      expect(
        children.map((c) => [c.code, c.name, c.subtype, c.isControl, c.collectionAccountId]),
      ).toEqual([
        ['1100-01', 'Wema Bank ··6789', 'bank', false, wema],
        ['1180-01', 'Paystack · Victoria Gardens Dev. Ltd', 'clearing', true, gw],
      ])
      expect(children[1]?.parentId).toBe(clearing)
      expect(children[1]?.currency).toBeNull()
      const chart = clientAs(tx, org.owner).client.accounting.chart
      const page = await chart.list({ q: '1180' })
      const row = page.items.find((a) => a.code === '1180-01')
      expect(row?.bankAccount).toMatchObject({
        id: gw,
        label: 'Paystack · Victoria Gardens Dev. Ltd',
      })
    }))
})
