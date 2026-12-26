import { auditWhat, CSV_BOM } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents } from '@/db/schema'
import { approvedJournalRequest } from '@/test/approved-request'
import { withRollback } from '@/test/db'
import { createCustomRole, createMember } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { cr, dr, writeEntry } from '../ledger.test-world'
import { type RawViewsWorld, rawViewsWorld } from './views.test-world'

// The CSV exports (Finance slice 4 owner Q2, plan §9 "Exports"): the account ledger with its
// running balance and the trial balance with its totals, plain numbers (no ₦, no apostrophe on a
// negative), a header block naming the company and period; the 50,000-line cap with the count;
// audited without amounts; Accounting export required, and two-step with it.

const TIMEOUT = { timeout: 180_000 }

/** Victoria: ₦1,000 in on 10 Dec, ₦1,250.50 out on 12 Dec (Wema goes ₦250.50 overdrawn). */
async function exportWorld(tx: DbOrTx) {
  const w = await rawViewsWorld(tx)
  const bank = { collectionAccountId: w.wema }
  await writeEntry(tx, w.org, {
    entityId: w.victoria.id,
    entryDate: '2026-12-10',
    lines: [dr(w.wemaChild, '1000.00', bank), cr(await w.accountId('3010'), '1000.00')],
  })
  await writeEntry(tx, w.org, {
    entityId: w.victoria.id,
    entryDate: '2026-12-12',
    lines: [dr(await w.accountId('6100'), '1250.50'), cr(w.wemaChild, '1250.50', bank)],
  })
  return w
}

const lines = async (file: File) => {
  // File.text() drops a byte-order mark; read the bytes to see Excel's UTF-8 mark is there.
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await file.arrayBuffer())
  expect(text.startsWith(CSV_BOM)).toBe(true)
  return text.slice(CSV_BOM.length).trimEnd().split('\r\n')
}

async function exported(tx: DbOrTx, w: RawViewsWorld, action: string) {
  return tx
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.organizationId, w.org.id), eq(auditEvents.action, action)))
}

describe('ledger exports', TIMEOUT, () => {
  it('exports an account ledger with its running balance in plain numbers, and audits it', () =>
    withRollback(async (tx) => {
      const w = await exportWorld(tx)
      const file = await clientAs(tx, w.org.owner).client.accounting.ledger.export({
        entityId: w.victoria.id,
        accountId: w.wemaChild,
        from: '2026-12-01',
        to: '2026-12-31',
      })
      expect(file.name).toBe('account-ledger-1100-01-2026-12-01-to-2026-12-31.csv')
      const rows = await lines(file)
      expect(rows.slice(0, 9)).toEqual([
        '"Company","Victoria Gardens Dev. Ltd"',
        '"Account","1100-01 Wema Bank ··6789"',
        '"From","2026-12-01"',
        '"To","2026-12-31"',
        // The factory starts the books with no catch-up finished: still posting, and it says so.
        '"Books","Still posting records since the books started"',
        '"Period","Not locked"',
        '"Amounts","Naira"',
        '"Opening balance",0.00',
        '"Closing balance",-250.50',
      ])
      expect(rows[10]).toBe(
        '"Date","Entry","Description","Source","Debit","Credit","Currency","Currency amount","Rate","Rate source","Rate date","Sale","Buyer","Project","Memo","Balance"',
      )
      expect(rows.slice(11)).toEqual([
        '"2026-12-10","JE-0001","Test entry","Manual journal",1000.00,0.00,"NGN",1000.00,"","","","","","","",1000.00',
        '"2026-12-12","JE-0002","Test entry","Manual journal",0.00,1250.50,"NGN",-1250.50,"","","","","","","",-250.50',
      ])
      const [event] = await exported(tx, w, 'finance.account_ledger.exported')
      expect(event).toMatchObject({
        targetType: 'entity',
        targetId: w.victoria.id,
        targetLabel: 'Victoria Gardens Dev. Ltd',
        metadata: { count: 2, account: '1100-01', from: '2026-12-01', to: '2026-12-31' },
      })
      expect(JSON.stringify(event?.metadata)).not.toContain('1250')
      expect(
        auditWhat('finance.account_ledger.exported', {
          targetLabel: event?.targetLabel ?? null,
          metadata: event?.metadata as Record<string, unknown>,
        }),
      ).toBe('Exported the ledger of 1100-01 for Victoria Gardens Dev. Ltd · 2 lines')
    }))

  it('rolls the year in the file as on screen: income resets at the year start', () =>
    withRollback(async (tx) => {
      const w = await exportWorld(tx)
      const income = await w.accountId('4200')
      const bank = { collectionAccountId: w.wema }
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: '2026-12-20',
        lines: [dr(w.wemaChild, '1000.00', bank), cr(income, '1000.00')],
      })
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: '2027-01-05',
        lines: [dr(w.wemaChild, '400.00', { collectionAccountId: w.wema }), cr(income, '400.00')],
      })
      const file = await clientAs(tx, w.org.owner).client.accounting.ledger.export({
        entityId: w.victoria.id,
        accountId: income,
        from: '2026-12-01',
        to: '2027-01-31',
      })
      const rows = await lines(file)
      expect(rows.slice(7, 9)).toEqual(['"Opening balance",0.00', '"Closing balance",-400.00'])
      expect(rows.slice(11).map((r) => r.split(',').at(-1))).toEqual(['-1000.00', '-400.00'])
    }))

  it('exports the trial balance with Dr and Cr columns and its totals, and audits it', () =>
    withRollback(async (tx) => {
      const w = await exportWorld(tx)
      const file = await clientAs(tx, w.org.owner).client.accounting.trialBalance.export({
        entityId: w.victoria.id,
        asAt: '2026-12-31',
      })
      expect(file.name).toBe('trial-balance-2026-12-31.csv')
      const rows = await lines(file)
      expect(rows.slice(0, 3)).toEqual([
        '"Company","Victoria Gardens Dev. Ltd"',
        '"As at","2026-12-31"',
        '"From","2026-12-01"',
      ])
      expect(rows.slice(9)).toEqual([
        '"1100-01","Wema Bank ··6789","asset",0.00,0.00,1000.00,1250.50,0.00,250.50,"","",""',
        '"3010","Share capital","equity",0.00,0.00,0.00,1000.00,0.00,1000.00,"","",""',
        '"6100","Marketing","expense",0.00,0.00,1250.50,0.00,1250.50,0.00,"","",""',
        '"Total","","",0.00,0.00,2250.50,2250.50,1250.50,1250.50,"","",""',
      ])
      const [event] = await exported(tx, w, 'finance.trial_balance.exported')
      expect(event?.metadata).toEqual({
        count: 3,
        asAt: '2026-12-31',
        from: '2026-12-01',
        period: 'year',
        show: 'with_balance',
      })
    }))

  it('refuses more than 50,000 lines, naming the count', () =>
    withRollback(async (tx) => {
      const w = await rawViewsWorld(tx)
      const prepay = await w.accountId('1240')
      const equity = await w.accountId('3200')
      // 50,001 two-line entries written in bulk, guards off (they check each entry at commit).
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`
        with e as (
          insert into journal_entries (organization_id, entity_id, number, entry_date,
            source_type, source_id, event, description, line_count, approval_request_id)
          select ${w.org.id}, ${w.victoria.id}, n, date '2026-12-01' + (n % 28), 'manual_journal',
            uuidv7(), 'posted', 'Bulk', 2, ${await approvedJournalRequest(tx, w.org.id)}::uuid
          from generate_series(1, 50001) n
          returning id, entry_date
        )
        insert into journal_lines (organization_id, entity_id, entry_id, entry_date, position,
          account_id, debit, credit, currency, currency_amount)
        select ${w.org.id}, ${w.victoria.id}, e.id, e.entry_date, p,
          case when p = 1 then ${prepay}::uuid else ${equity}::uuid end,
          case when p = 1 then 1 else 0 end, case when p = 1 then 0 else 1 end, 'NGN',
          case when p = 1 then 1 else -1 end
        from e, generate_series(1, 2) p
      `)
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(
        clientAs(tx, w.org.owner).client.accounting.ledger.export({
          entityId: w.victoria.id,
          accountId: prepay,
          from: '2026-12-01',
          to: '2026-12-31',
        }),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'too_many_lines' },
        message: 'Narrow the dates to export. This period has 50,001 lines.',
      })
      expect(await exported(tx, w, 'finance.account_ledger.exported')).toEqual([])
    }))

  it('needs Accounting export, and two-step with it', () =>
    withRollback(async (tx) => {
      const w = await exportWorld(tx)
      const input = { entityId: w.victoria.id, asAt: '2026-12-31' }
      const viewOnly = await createCustomRole(tx, w.org, {
        name: 'Ledger reader',
        permissions: { accounting: ['view'] },
      })
      const reader = await createMember(tx, w.org, { role: 'sales', roleId: viewOnly.id })
      const c = clientAs(tx, reader.user).client.accounting
      expect((await c.trialBalance.get(input)).balanced).toBe(true)
      await expect(c.trialBalance.export(input)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        message: expect.stringContaining('export the ledger'),
      })
      const exporter = await createCustomRole(tx, w.org, {
        name: 'Ledger exporter',
        permissions: { accounting: ['view', 'export'] },
        requiresTwoStep: true,
      })
      const noTwoStep = await createMember(tx, w.org, { role: 'sales', roleId: exporter.id })
      await expect(
        clientAs(tx, noTwoStep.user).client.accounting.trialBalance.export(input),
      ).rejects.toMatchObject({ code: 'FORBIDDEN', data: { reason: 'two_step_setup_required' } })
    }))
})
