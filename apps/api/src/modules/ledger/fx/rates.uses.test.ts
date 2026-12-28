import { discardDraftInput, saveDraftInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents } from '@/db/schema'
import { receiptsWorld } from '@/modules/payments/receipts.test-world'
import { TODAY as SALE_DAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { createMember, ledgerReady } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { bankAccount, DAY } from '../ledger.test-world'
import { discardDraft, saveDraft } from '../manual/draft'
import { draftInput, manualWorld } from '../manual/manual.test-world'
import { addRateRow } from './fx.test-world'
import { OTHER_COMPANY_USE } from './rates-used'

// The review's fixes (Finance slice 7 PR 1): a discarded draft cites nothing, "used by" never
// names a record outside the viewer's companies, hidden characters get words, and the receipt's
// CBN comparison comes from the list whatever the request says.

const T = { timeout: 120_000 }
const P = { page: 1, pageSize: 25 }

const reason = (e: unknown) => {
  const x = e as { code?: string; data?: { reason?: string }; message?: string }
  return x.code ? `${x.code}:${x.data?.reason ?? ''}` : String(x.message)
}

describe('a discarded journal draft', T, () => {
  it('no longer makes its rate used', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const account = await bankAccount(tx, w.org, w.victoria.id, {
        bankName: 'Access GBP',
        number: 'GB29NWBK60161331926819',
        currency: 'GBP',
      })
      await ledgerReady(tx, w.org)
      const { rows } = await tx.execute<{ id: string }>(sql`select id from ledger_accounts
        where organization_id = ${w.org.id} and collection_account_id = ${account}`)
      const id = await addRateRow(tx, w.org, { date: DAY, rate: '1960' })
      const draft = await saveDraft(
        w.ctx.aisha,
        saveDraftInput.parse(
          draftInput(w, {
            lines: [
              {
                accountId: rows[0]?.id,
                side: 'debit',
                amount: '100.00',
                fx: { rate: '1960', source: 'cbn_official', date: DAY },
              },
            ],
          }),
        ),
      )
      const rates = clientAs(tx, w.aisha.user).client.accounting.fx.rates
      expect((await rates.list(P)).items[0]).toMatchObject({ id, used: true })
      await discardDraft(
        w.ctx.aisha,
        discardDraftInput.parse({ id: draft.id, version: draft.version }),
      )
      expect((await rates.list(P)).items[0]).toMatchObject({ id, used: false, usedCount: 0 })
      await expect(rates.correct({ id, version: 1, rate: '1961' })).resolves.toMatchObject({
        version: 2,
      })
    }))
})

describe('"used by" and the viewer’s companies', T, () => {
  it('names a record in another company generically, never its number or company', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const id = await addRateRow(tx, w.org, { date: SALE_DAY, rate: '1960' })
      await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
      const parkviewOnly = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.parkview.id],
      })
      const theirs = clientAs(tx, parkviewOnly.user).client.accounting.fx.rates
      const [row] = (await theirs.list(P)).items
      expect(row).toMatchObject({ id, used: true, usedCount: 1, usedBy: OTHER_COMPANY_USE })
      const mine = w.client(w.tunde.user).client.accounting.fx.rates
      expect((await mine.list(P)).items[0]?.usedBy).toMatch(/^SUB-/)
    }))
})

describe('hidden characters', T, () => {
  it('refuses a NUL in a withdraw reason as bad input, not a server error', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const id = await addRateRow(tx, w.org, { date: SALE_DAY, rate: '1960' })
      await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
      const rates = w.client(w.tunde.user).client.accounting.fx.rates
      const call = rates.withdraw({ id, version: 1, reason: 'Wrong\u0000day' })
      expect(await call.catch(reason)).toMatch(/^BAD_REQUEST/)
    }))
})

describe('the receipt’s CBN comparison', T, () => {
  it('comes from the list even when the request claims the CBN rate', () =>
    withRollback(async (tx) => {
      const w = await receiptsWorld(tx)
      const sub = await w.offer('A-03', w.chidi.id, { fx: { rate: '1960' } })
      await addRateRow(tx, w.org, { date: SALE_DAY, rate: '1960' })
      // Typed as "CBN" at another figure: compared with the listed CBN rate, so edited.
      await w.record(w.tunde.user, sub, '100.00', {
        currency: 'GBP',
        fx: { rate: '1999', source: 'cbn_official', date: SALE_DAY },
        method: 'foreign_transfer',
        account: w.vgGbp,
      })
      const [audit] = await tx
        .select({ metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(sql`${auditEvents.organizationId} = ${w.org.id}
          and ${auditEvents.action} = 'finance.receipt.recorded'`)
      expect(audit?.metadata).toMatchObject({
        fxRate: '1999.000000',
        cbnRate: '1960.000000',
        edited: true,
        offPercent: '2.0',
      })
      // A comparison sent with the receipt is refused, never trusted.
      const input = await w.input(sub, '100.00', {
        currency: 'GBP',
        fx: { rate: '1960', source: 'cbn_official', date: SALE_DAY },
        method: 'foreign_transfer',
        account: w.vgGbp,
      })
      const claimed = { ...input, cbnRate: '1999', edited: false }
      const out = w
        .client(w.tunde.user)
        .client.finance.receipts.record(claimed as unknown as typeof input)
      expect(await out.catch(reason)).toMatch(/^BAD_REQUEST/)
    }))
})
