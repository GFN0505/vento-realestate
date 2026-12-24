import { CHART_TEMPLATE } from '@vento/shared'
import { and, eq, isNotNull } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { bankAccount } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { archiveEntityRow, createEntity, createOrganization } from '@/test/factories'
import { auditEvents, booksSettings } from './schema'
import { seedLedger } from './seed-ledger'

// The golden thread's chart (seed-ledger.ts): on in the four live companies, never the archived
// one, a ledger account per bank account, no books started, and once only.

describe('seedLedger', () => {
  it('sets up the chart in every live company with no books started, once', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const names = [
        'Vento Homes Ltd',
        'Victoria Gardens Dev. Ltd',
        'Parkview Homes Ltd',
        'Lekki Pearl Estates Ltd',
      ]
      const companies = []
      for (const name of names) companies.push(await createEntity(tx, org, { name }))
      await archiveEntityRow(
        tx,
        await createEntity(tx, org, { name: 'Old Ikoyi SPV Ltd' }),
        org.owner,
      )
      await bankAccount(tx, org, companies[1]?.id ?? '')
      await bankAccount(tx, org, companies[2]?.id ?? '', {
        bankName: 'Access Bank',
        number: '0987654321',
      })
      const input = { organizationId: org.id, owner: org.owner }
      const first = await seedLedger(tx, input)
      expect(first).toEqual({ accounts: CHART_TEMPLATE.length + 2, bankAccounts: 2, companies: 4 })
      expect(await seedLedger(tx, input)).toEqual(first)
      const started = await tx
        .select()
        .from(booksSettings)
        .where(and(eq(booksSettings.organizationId, org.id), isNotNull(booksSettings.startedAt)))
      expect(started).toEqual([])
      const events = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, org.id),
            eq(auditEvents.action, 'finance.chart.created'),
          ),
        )
      expect(events).toHaveLength(1)
    }))
})
