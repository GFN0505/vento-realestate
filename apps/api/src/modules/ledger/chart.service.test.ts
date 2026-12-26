import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { entities, ledgerAccountCompanies } from '@/db/schema'
import { withRollback } from '@/test/db'
import { archiveEntityRow, createEntity, createMember, createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { chartWorld } from './chart.test-world'
import { cr, DAY, dr, writeEntry } from './ledger.test-world'

// The Chart of accounts through the router (Finance slice 2 plan §4, §9 "Chart service and setup"):
// the first open sets the chart up, then add, rename, archive, restore and switch, each refused in
// words where it would break the ledger, and each audited with before and after.

const T = { timeout: 60_000 }

describe('chart list', T, () => {
  it('sets the chart up on first open, once, and pages it by code', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
      const client = clientAs(tx, org.owner).client
      const first = await client.accounting.chart.list({ pageSize: 10 })
      expect(first).toMatchObject({ setUpNow: true, templateVersion: 2, page: 1, pageSize: 10 })
      expect(first.items.map((a) => a.code)).toEqual([...first.items.map((a) => a.code)].sort())
      expect(first.total).toBe(first.counts.active)
      expect(first.total).toBeGreaterThanOrEqual(55)
      const again = await client.accounting.chart.list({ q: '2200' })
      expect(again.setUpNow).toBe(false)
      expect(again.items[0]).toMatchObject({
        code: '2200',
        roles: ['contract_liability'],
        off: [],
        archived: false,
        hasLines: false,
      })
    }))

  it('names each bank account under its parent, only within the viewer’s companies', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const all = await w.client().accounting.chart.list({ q: '1100' })
      expect(all.items.map((a) => [a.code, a.bankAccount?.label ?? null])).toEqual([
        ['1100', null],
        ['1100-01', 'Wema Bank ··6789'],
        ['1100-02', 'Access Bank ··4321'],
      ])
      expect(all.items[1]?.off).toEqual([])
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const theirs = await w.client(kemi.user).accounting.chart.list({ q: '1100' })
      expect(theirs.items.map((a) => a.code)).toEqual(['1100', '1100-02'])
      expect(theirs.items[0]?.off).toEqual([])
    }))

  it('filters by class, search and archived, and counts both chips', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const marketing = await w.row('6100')
      await w.client().accounting.chart.archive({ id: marketing.id, version: marketing.version })
      const costs = await w.client().accounting.chart.list({ class: 'expense', q: 'market' })
      expect(costs).toMatchObject({ items: [], total: 0, counts: { active: 0, archived: 1 } })
      const archived = await w.client().accounting.chart.list({ show: 'archived' })
      expect(archived.items.map((a) => a.code)).toEqual(['6100'])
      // A typed % is a character, not a wildcard.
      expect((await w.client().accounting.chart.list({ q: '%' })).total).toBe(0)
    }))

  it('narrows companies to the one chosen, and refuses one outside the viewer’s scope', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const marketing = await w.row('6100')
      await w
        .client()
        .accounting.chart.switch({ id: marketing.id, entityId: w.victoria.id, on: false })
      await w
        .client()
        .accounting.chart.switch({ id: marketing.id, entityId: w.parkview.id, on: false })
      const page = await w.client().accounting.chart.list({ entityId: w.parkview.id, q: '6100' })
      expect(page.items[0]?.off).toEqual([w.parkview.id])
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      await expect(
        w.client(kemi.user).accounting.chart.list({ entityId: w.victoria.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})

describe('adding an account', T, () => {
  it('adds 6150 Site insurance on in every company and audits it', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const made = await w.client().accounting.chart.create({
        code: '6150',
        name: ' Site insurance ',
        class: 'expense',
        subtype: 'operating_expense',
      })
      expect(made).toMatchObject({ code: '6150', name: 'Site insurance', roles: [], version: 1 })
      expect(made.off).toEqual([])
      expect(await w.activation(made.id, w.parkview.id)).toBe(true)
      expect(await w.events(made.id)).toMatchObject([
        {
          action: 'finance.account.created',
          label: '6150 Site insurance',
          metadata: { companies: 2 },
        },
      ])
    }))

  it('refuses a taken code by name, and a code in another class’s range', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const c = w.client().accounting.chart
      await expect(
        c.create({ code: '6100', name: 'Adverts', class: 'expense', subtype: 'operating_expense' }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        message: 'Code 6100 is already used by Marketing.',
        data: { reason: 'code_taken' },
      })
      await expect(
        c.create({ code: '6150', name: 'Insurance', class: 'income', subtype: 'other_income' }),
      ).rejects.toMatchObject({
        message: 'Codes starting 6 are costs. Pick Costs or another code.',
        data: { reason: 'code_range' },
      })
    }))

  it('refuses a bad code and a type from another class before anything is read', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const c = w.client().accounting.chart
      for (const input of [
        { code: '615', name: 'Insurance', class: 'expense', subtype: 'operating_expense' },
        { code: '9150', name: 'Insurance', class: 'expense', subtype: 'operating_expense' },
        { code: '1100-09', name: 'Bank', class: 'asset', subtype: 'bank' },
        { code: '6150', name: 'Insurance', class: 'expense', subtype: 'revenue' },
      ] as const) {
        await expect(c.create(input)).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      }
    }))
})

describe('renaming an account', T, () => {
  it('renames with the version read, refuses a stale one, and audits before and after', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const before = await w.row('6100')
      const c = w.client().accounting.chart
      const renamed = await c.rename({ id: before.id, name: 'Marketing and adverts', version: 1 })
      expect(renamed).toMatchObject({ name: 'Marketing and adverts', version: 2 })
      await expect(c.rename({ id: before.id, name: 'Adverts', version: 1 })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'stale' },
      })
      expect(await w.events(before.id)).toMatchObject([
        {
          action: 'finance.account.renamed',
          before: { name: 'Marketing' },
          after: { name: 'Marketing and adverts' },
        },
      ])
    }))

  it('sends a bank account’s own ledger account to Bank accounts', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const wema = await w.row('1100-01')
      await expect(
        w.client().accounting.chart.rename({ id: wema.id, name: 'Wema', version: wema.version }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'bank_account' } })
    }))
})

describe('archiving and restoring', T, () => {
  it('archives and restores an account, idempotently, with both audited', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const prep = await w.row('1240')
      const c = w.client().accounting.chart
      const archived = await c.archive({ id: prep.id, version: 1 })
      expect(archived).toMatchObject({ archived: true, version: 2 })
      expect(await c.archive({ id: prep.id, version: 2 })).toMatchObject({ version: 2 })
      expect(await c.restore({ id: prep.id, version: 2 })).toMatchObject({ archived: false })
      expect((await w.events(prep.id)).map((e) => e.action)).toEqual([
        'finance.account.archived',
        'finance.account.restored',
      ])
    }))

  it('keeps a posting role’s account, a bank account’s own and one with a balance', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const c = w.client().accounting.chart
      const held = await w.row('2200')
      await expect(c.archive({ id: held.id, version: 1 })).rejects.toMatchObject({
        message: 'Vento Real Estate posts buyer money held here, so it stays.',
        data: { reason: 'role_account' },
      })
      const wema = await w.row('1100-01')
      await expect(c.archive({ id: wema.id, version: 1 })).rejects.toMatchObject({
        message: 'Wema Bank ··6789 keeps its own ledger account while the bank account exists.',
        data: { reason: 'bank_account' },
      })
      await w.balance('6100', '1240', '1250000.00')
      const marketing = await w.row('6100')
      await expect(c.archive({ id: marketing.id, version: 1 })).rejects.toMatchObject({
        message: 'Victoria Gardens Dev. Ltd has ₦1,250,000.00 on this account. Move it first.',
        data: { reason: 'has_balance' },
      })
      expect(marketing.hasLines).toBe(true)
      expect((await w.stored(marketing.id))?.archivedAt).toBeNull()
    }))

  it('names the role a remap gave the account', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const prep = await w.row('1240')
      // A role mapped behind the service's back (slice 5's remap, raced): the guard refuses.
      await tx.execute(sql`update ledger_posting_roles set account_id = ${prep.id}
        where organization_id = ${w.org.id} and role = 'suspense'`)
      await expect(
        w.client().accounting.chart.archive({ id: prep.id, version: 1 }),
      ).rejects.toMatchObject({
        message: 'Vento Real Estate posts money not yet identified here, so it stays.',
        data: { reason: 'role_account' },
      })
    }))
})

describe('switching an account per company', T, () => {
  it('switches off for one company and back on, audited, and Undo is the opposite call', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const marketing = await w.row('6100')
      const c = w.client().accounting.chart
      const off = await c.switch({ id: marketing.id, entityId: w.parkview.id, on: false })
      expect(off.off).toEqual([w.parkview.id])
      await c.switch({ id: marketing.id, entityId: w.parkview.id, on: false })
      const on = await c.switch({ id: marketing.id, entityId: w.parkview.id, on: true })
      expect(on.off).toEqual([])
      expect(await w.events(marketing.id)).toMatchObject([
        { action: 'finance.account.switched_off', before: { on: true }, after: { on: false } },
        { action: 'finance.account.switched_on', metadata: { companyName: 'Parkview Homes Ltd' } },
      ])
    }))

  it('refuses a role account, a bank account’s own and a balance in that company only', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const c = w.client().accounting.chart
      const held = await w.row('2200')
      await expect(
        c.switch({ id: held.id, entityId: w.parkview.id, on: false }),
      ).rejects.toMatchObject({ data: { reason: 'role_account' } })
      const wema = await w.row('1100-01')
      await expect(
        c.switch({ id: wema.id, entityId: w.victoria.id, on: false }),
      ).rejects.toMatchObject({ data: { reason: 'bank_account' } })
      await expect(
        c.switch({ id: wema.id, entityId: w.parkview.id, on: false }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await w.balance('6100', '1240', '500.00')
      const marketing = await w.row('6100')
      await expect(
        c.switch({ id: marketing.id, entityId: w.victoria.id, on: false }),
      ).rejects.toMatchObject({ data: { reason: 'has_balance' } })
      await c.switch({ id: marketing.id, entityId: w.parkview.id, on: false })
    }))

  it('lets a company-limited member switch in their company, not another', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const marketing = await w.row('6100')
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const c = w.client(kemi.user).accounting.chart
      const off = await c.switch({ id: marketing.id, entityId: w.parkview.id, on: false })
      expect(off.off).toEqual([w.parkview.id])
      await expect(
        c.switch({ id: marketing.id, entityId: w.victoria.id, on: false }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const rows = await tx
        .select({ off: ledgerAccountCompanies.switchedOffAt })
        .from(ledgerAccountCompanies)
        .where(eq(ledgerAccountCompanies.accountId, marketing.id))
      expect(rows.filter((r) => r.off !== null)).toHaveLength(1)
    }))
})

describe('chart fix pass: rows, retries, foreign balances, set-up', T, () => {
  it('keeps an account on in a company archived when it was added and restored after', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      await archiveEntityRow(tx, w.parkview)
      const made = await w.client().accounting.chart.create({
        code: '6150',
        name: 'Site insurance',
        class: 'expense',
        subtype: 'operating_expense',
      })
      await tx
        .update(entities)
        .set({ status: 'active', archivedAt: null, archivedByUserId: null })
        .where(eq(entities.id, w.parkview.id))
      const page = await w.client().accounting.chart.list({ entityId: w.parkview.id, q: '6150' })
      expect(page.items[0]).toMatchObject({ id: made.id, off: [] })
      expect(await w.activation(made.id, w.parkview.id)).toBe(true)
      const off = await w
        .client()
        .accounting.chart.switch({ id: made.id, entityId: w.parkview.id, on: false })
      expect(off.off).toEqual([w.parkview.id])
    }))

  it('fills a company’s missing row at the next read, books row or not', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const made = await tx.execute<{ id: string }>(sql`
        insert into ledger_accounts (organization_id, code, name, class, subtype)
        values (${w.org.id}, '6160', 'Late cost', 'expense', 'operating_expense') returning id`)
      const id = made.rows[0]?.id ?? ''
      expect(await w.activation(id, w.victoria.id)).toBeNull()
      await w.client().accounting.chart.list({})
      expect(await w.activation(id, w.victoria.id)).toBe(true)
      expect(await w.activation(id, w.parkview.id)).toBe(true)
    }))

  it('returns the row when an archive or restore is retried with the old version', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const prep = await w.row('1240')
      const c = w.client().accounting.chart
      await c.archive({ id: prep.id, version: 1 })
      expect(await c.archive({ id: prep.id, version: 1 })).toMatchObject({
        archived: true,
        version: 2,
      })
      await c.restore({ id: prep.id, version: 2 })
      expect(await c.restore({ id: prep.id, version: 2 })).toMatchObject({
        archived: false,
        version: 3,
      })
      expect((await w.events(prep.id)).length).toBe(2)
    }))

  it('refuses archiving while a foreign currency is held, even at zero naira', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const marketing = await w.accountId('6100')
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [
          dr(marketing, '196000.00', {
            currency: 'GBP',
            currencyAmount: '100.00',
            fxRate: '1960.000000',
            fxRateSource: 'cbn_official',
            fxRateDate: DAY,
          }),
          cr(marketing, '196000.00'),
        ],
      })
      await expect(
        w.client().accounting.chart.archive({ id: marketing, version: 1 }),
      ).rejects.toMatchObject({
        message: 'Victoria Gardens Dev. Ltd has £100.00 on this account. Move it first.',
        data: { reason: 'has_balance' },
      })
    }))

  it('asks to open Accounting first for a company not set up yet', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const marketing = await w.row('6100')
      const later = await createEntity(tx, w.org, { name: 'Zenith Land Ltd' })
      await expect(
        w.client().accounting.chart.switch({ id: marketing.id, entityId: later.id, on: false }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        message: "This company's books aren't set up yet. Open Accounting first, then try again.",
        data: { reason: 'ledger_not_set_up' },
      })
    }))

  it('refuses restoring a bank account’s own ledger account, in support’s words', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const wema = await w.row('1100-01')
      await tx.execute(sql`update ledger_accounts set archived_at = now(),
        archived_by_user_id = ${w.org.owner.id}, version = version + 1 where id = ${wema.id}`)
      await expect(
        w.client().accounting.chart.restore({ id: wema.id, version: 2 }),
      ).rejects.toMatchObject({
        message:
          "Wema Bank ··6789's own ledger account can't be restored here. Ask Vento Real Estate support.",
        data: { reason: 'bank_account' },
      })
    }))
})
