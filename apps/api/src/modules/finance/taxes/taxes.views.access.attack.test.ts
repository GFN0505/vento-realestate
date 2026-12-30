import { CSV_BOM, lagosTodayIso } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { closeChecklistOf } from '@/modules/ledger/close/checklist-read'
import { finishCatchUp, lockAs } from '@/modules/ledger/close/close.test-world'
import { cr, dr, writeEntry } from '@/modules/ledger/ledger.test-world'
import { withRollback } from '@/test/db'
import { createMember, createOrganization, createVendor, setStage } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { askReversal, reverseAs } from '../bills/bills-reversal.test-world'
import { financeHome } from '../home.service'
import { financeOverview } from '../overview.service'
import { openMonths } from './periods'
import { exportSchedule } from './schedule-export'
import { startBooksLike, writeHistory } from './taxes.history.test-world'
import {
  ADE_TAX_ID,
  nrsKey,
  ogunKey,
  REMIT_ON,
  remitAs,
  remitIn,
  type TaxesWorld,
  taxesWorld,
} from './taxes.test-world'

// Attacks on PR 3's export, scoping and checklist.
const T = { timeout: 120_000 }
const DEC_END = '2026-12-31'
const JAN_END = '2027-01-31'

async function textOf(file: File) {
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await file.arrayBuffer())
  return text.slice(CSV_BOM.length)
}

/** Every cell of a CSV, quotes and line breaks inside cells honoured. */
function cells(text: string): string[] {
  return [...text.matchAll(/"((?:[^"]|"")*)"|([^",\r\n]+)/g)].map((m) =>
    m[1] === undefined ? (m[2] ?? '') : m[1].replaceAll('""', '"'),
  )
}

async function replica(tx: DbOrTx, run: () => Promise<unknown>) {
  await tx.execute(sql`set local session_replication_role = replica`)
  await run()
  await tx.execute(sql`set local session_replication_role = origin`)
}

const accountOf = async (tx: DbOrTx, org: string, code: string) => {
  const r = await tx.execute<{ id: string }>(sql`select id from ledger_accounts
    where organization_id = ${org} and code = ${code}`)
  return r.rows[0]?.id ?? ''
}

const item = async (w: TaxesWorld, through: string, key: string) => {
  const list = await closeChecklistOf(await w.ctx(w.org.owner), {
    entityId: w.victoria.id,
    through,
  })
  return list.items.find((i) => i.key === key)
}

describe('the schedule export against spreadsheet formulas', () => {
  const HOSTILE = [
    '=HYPERLINK("http://x.test","pay")',
    '+2348000000000',
    '-2+3',
    '@SUM(A1)',
    '\t=1+1',
    '\r=1+1',
    'Ade, "Roofing"\n=1+1',
  ]

  it.each(HOSTILE)('never starts a cell with a formula for %j', (name) =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await remitAs(tx, w, remitIn(w))
      await replica(tx, async () => {
        await tx.execute(sql`update contacts set name = ${name}
          where organization_id = ${w.org.id} and id = ${w.roofing.id}`)
        await tx.execute(sql`update vendor_bills set invoice_number = ${name}
          where organization_id = ${w.org.id}`)
        await tx.execute(sql`update entities set name = ${name}, tin = ${name}
          where organization_id = ${w.org.id} and id = ${w.victoria.id}`)
        await tx.execute(sql`update wht_remittances set reference = ${name}
          where organization_id = ${w.org.id}`)
      })
      const all = cells(await textOf(await exportSchedule(await w.ctx(), nrsKey(w), REMIT_ON)))
      expect(all.filter((c) => /^[=+\-@\t\r]/.test(c))).toEqual([])
      const safe = /^[=+\-@\t\r]/.test(name) ? `'${name}` : name
      // company, company TIN, vendor, two invoices, two references (at least six).
      expect(all.filter((c) => c === safe).length).toBeGreaterThanOrEqual(6)
    }),
  )

  it('audits a person’s export without the TIN’s digits or any amount', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx, { ade: true })
      const text = await textOf(await exportSchedule(await w.ctx(), ogunKey(w), REMIT_ON))
      expect(text).toContain('"••••4821"')
      expect(text).not.toContain(ADE_TAX_ID)
      const audit = await tx.execute<{ label: string; metadata: unknown }>(sql`
        select target_label as label, metadata from audit_events
        where organization_id = ${w.org.id} and action = 'finance.wht.schedule_exported'`)
      expect(audit.rows).toEqual([
        {
          label: 'Victoria Gardens Dev. Ltd',
          metadata: { count: 1, month: '2026-12', authority: 'state', state: 'Ogun' },
        },
      ])
    }),
  )
})

describe('the schedule export’s cap', () => {
  it('takes exactly 50,000 lines and refuses 50,001, auditing only the file made', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const add = (from: number, to: number) =>
        replica(tx, () =>
          tx.execute(sql`
            insert into bill_payment_wht (organization_id, entity_id, payment_id, bill_id,
              bill_line_id, position, category, rule_id, rate, multiplier, line_amount, base,
              amount, authority, authority_state)
            select w.organization_id, w.entity_id, w.payment_id, w.bill_id, gen_random_uuid(),
              (g % 30000)::smallint, w.category, w.rule_id, w.rate, w.multiplier, 1, 1, 0.02,
              w.authority, w.authority_state
            from bill_payment_wht w, generate_series(${from}::int, ${to}::int) g
            where w.organization_id = ${w.org.id} and w.payment_id = ${w.buaPayment}
              and w.amount > 0 and w.line_amount > 1`),
        )
      await add(1, 49_998)
      const file = await exportSchedule(await w.ctx(), nrsKey(w), REMIT_ON)
      const lines = (await textOf(file)).trimEnd().split('\r\n')
      expect(lines.length - 7).toBe(50_000)
      await add(49_999, 49_999)
      await expect(exportSchedule(await w.ctx(), nrsKey(w), REMIT_ON)).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: expect.stringContaining('50,001'),
      })
      const audits = await tx.execute<{ n: number }>(sql`select count(*)::int as n
        from audit_events where organization_id = ${w.org.id}
        and action = 'finance.wht.schedule_exported'`)
      expect(audits.rows[0]?.n).toBe(1)
    }),
  )
})

describe('who may export', () => {
  it('is not found for another organization, whichever organization’s company is asked', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const other = await createOrganization(tx)
      const theirs = clientAs(tx, other.owner).client.finance.taxes
      await expect(theirs.exportSchedule(nrsKey(w))).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const audits = await tx.execute<{ n: number }>(sql`select count(*)::int as n
        from audit_events where action = 'finance.wht.schedule_exported'
        and organization_id in (${w.org.id}, ${other.id})`)
      expect(audits.rows[0]?.n).toBe(0)
    }),
  )

  it('allows Finance and Admin, and refuses viewers, Sales, limits and Taxes off', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const call = async (o: Parameters<typeof createMember>[2]) => {
        const m = await createMember(tx, w.org, o)
        return w.client(m.user).finance.taxes.exportSchedule(nrsKey(w))
      }
      await expect(call({ role: 'finance' })).resolves.toBeInstanceOf(File)
      await expect(call({ role: 'admin' })).resolves.toBeInstanceOf(File)
      await expect(call({ role: 'viewer' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(call({ role: 'sales' })).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(call({ role: 'finance', entityIds: [w.parkview.id] })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(call({ role: 'finance', projectIds: [w.project.id] })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await setStage(tx, 'finance.tax', 'off')
      await expect(w.client().finance.taxes.exportSchedule(nrsKey(w))).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }),
  )

  it('allows ten a minute for a person and refuses the eleventh', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const taxes = clientAs(tx, w.org.owner, { rateLimit: true }).client.finance.taxes
      for (let i = 0; i < 10; i++) await taxes.exportSchedule(nrsKey(w))
      await expect(taxes.exportSchedule(nrsKey(w))).rejects.toMatchObject({
        code: 'TOO_MANY_REQUESTS',
      })
    }),
  )
})

describe('a member limited to one company', () => {
  it('sees only that company on the tile and Home, and nothing for the other', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await startBooksLike(tx, w, w.parkview.id)
      await writeHistory(tx, w, [
        { entityId: w.parkview.id, paidOn: '2026-12-10', who: 'nrs', amount: '77.00' },
      ])
      const m = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const day = '2027-01-20'
      const tile = (await financeOverview(await w.ctx(m.user), {}, day)).taxesDue
      expect(tile).toMatchObject({ next: { amountNgn: '77.00' }, moreNgn: '0.00' })
      expect(JSON.stringify(tile)).not.toContain('Victoria')
      const home = await financeHome(await w.ctx(m.user), {}, day)
      expect(home.whtDue?.map((r) => r.amount)).toEqual(['77.00'])
      const asked = await financeOverview(await w.ctx(m.user), { entityId: w.victoria.id }, day)
      expect(asked.taxesDue).toBeUndefined()
    }),
  )

  it('does not learn another company’s last remittance date', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await startBooksLike(tx, w, w.parkview.id)
      await remitAs(tx, w, remitIn(w))
      const m = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const tile = (await financeOverview(await w.ctx(m.user), {}, '2027-01-20')).taxesDue
      expect(tile).toMatchObject({ next: null, lastRemittedOn: null })
    }),
  )

  it('shows another organization nothing of this one', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const other = await createOrganization(tx)
      const theirs = clientAs(tx, other.owner).client.finance
      const tile = await theirs.overview({ entityId: w.victoria.id }).catch((e) => e.code)
      expect(JSON.stringify(tile)).not.toMatch(/892000|Victoria/)
    }),
  )
})

describe('the checklist’s WHT items under attack', () => {
  it('says nothing is left for a month with no WHT of its own', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await remitAs(tx, w, remitIn(w))
      expect(await item(w, JAN_END, 'wht_to_remit')).toMatchObject({
        state: 'done',
        detail: expect.stringMatching(/^Nothing left to remit for .*January 2027\.$/),
        amount: '0.00',
        rows: [],
      })
    }),
  )

  it('names a 2315 difference for the state’s vendor and links 2315', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx, { ade: true })
      const state = await accountOf(tx, w.org.id, '2315')
      const equity = await accountOf(tx, w.org.id, '3100')
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: '2026-12-31',
        lines: [dr(equity, '500.00'), cr(state, '500.00', { contactId: w.roofer.id })],
      })
      const payable = await item(w, DEC_END, 'wht_payable')
      expect(payable).toMatchObject({
        state: 'open',
        count: 1,
        amount: '500.00',
        link: { accountCode: '2315' },
      })
      expect(payable?.rows[0]).toMatchObject({ amount: '500.00' })
      expect(payable?.rows[0]?.label).toMatch(/ · 2315$/)
    }),
  )

  it('never nets two vendors’ opposite journals, and caps the rows at five', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const nrs = await accountOf(tx, w.org.id, '2310')
      const vendors = []
      for (let i = 1; i <= 6; i++) {
        vendors.push(await createVendor(tx, w.org, { name: `Vendor ${i}` }))
      }
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        entryDate: '2026-12-21',
        lines: [
          ...vendors.map((v, i) => cr(nrs, `${i + 1}.00`, { contactId: v.id })),
          dr(nrs, '21.00', { contactId: w.roofing.id }),
        ],
      })
      expect(await item(w, DEC_END, 'wht_payable')).toMatchObject({
        state: 'open',
        count: 7,
        amount: '42.00',
        more: 2,
      })
    }),
  )

  it('lets December lock with WHT ready to remit still open, and shows it after', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await finishCatchUp(tx, w.org.id, w.victoria.id)
      const owner = await w.ctx(w.org.owner)
      const list = await closeChecklistOf(owner, { entityId: w.victoria.id, through: JAN_END })
      const open = list.items.filter((i) => i.state === 'open')
      expect(open.map((i) => i.key)).toContain('wht_to_remit')
      await lockAs(
        owner,
        w as unknown as Parameters<typeof lockAs>[1],
        JAN_END,
        {
          seenOpen: list.open,
          seenItems: list.items
            .filter((i) => i.state !== 'done')
            .map((i) => ({ key: i.key, amount: i.amount })),
          reason: 'Accountant agreed to close',
        },
        '2027-02-10',
      )
      const stored = await tx.execute<{ c: string }>(sql`select checklist::text as c
        from period_locks where organization_id = ${w.org.id}`)
      expect(stored.rows[0]?.c).toContain('wht_to_remit')
      expect(await item(w, JAN_END, 'wht_to_remit')).toMatchObject({ state: 'open' })
    }),
  )

  it('keeps December’s WHT payable agreeing when January’s remittance covers it', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx, { ade: true })
      await remitAs(tx, w, remitIn(w))
      for (const through of [DEC_END, JAN_END]) {
        expect(await item(w, through, 'wht_payable')).toMatchObject({ state: 'done' })
      }
    }),
  )
})

describe('payment reversals and the views', () => {
  it('refuses to reverse a remitted payment, so nothing comes back as owed', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await remitAs(tx, w, remitIn(w))
      await expect(askReversal(w, w.buaPayment)).rejects.toMatchObject({
        data: { reason: 'wht_remitted' },
      })
      expect(await openMonths(tx, w.org.id, [w.victoria], null)).toEqual([])
      const tile = (await financeOverview(await w.ctx(), {}, '2027-02-01')).taxesDue
      expect(tile).toMatchObject({ next: null, overdueNgn: '0.00', lastRemittedOn: REMIT_ON })
    }),
  )

  it('drops a reversed payment from the views and keeps WHT payable agreeing', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await reverseAs({ ...w, paymentId: w.buaPayment })
      const tile = (await financeOverview(await w.ctx(), {}, '2027-01-10')).taxesDue
      expect(tile?.next?.amountNgn).toBe('500000.00')
      const month = lagosTodayIso().slice(0, 7)
      const [y = 0, m = 0] = month.split('-').map(Number)
      const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
      for (const through of [DEC_END, end]) {
        expect(await item(w, through, 'wht_payable')).toMatchObject({ state: 'done' })
      }
    }),
  )
})
