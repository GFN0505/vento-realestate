import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, ledgerAccounts, ledgerCharts } from '@/db/schema'
import { withRollback } from '@/test/db'
import {
  archiveEntityRow,
  createCustomRole,
  createEntity,
  createMember,
  createOrganization,
  createProject,
  setOverride,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { type ChartWorld, chartWorld } from './chart.test-world'
import { bankAccount, cr, dr, writeEntry } from './ledger.test-world'

// The chart through the router, adversarially (Finance slice 2 plan §4, §6, §9): every procedure
// against custom roles and company or project limits, each refusal in its exact words, repeat
// calls that must leave no trace, and the list's paging, counts, filters and first-read setup.

const T = { timeout: 60_000 }

/** How many creation events the organization has (a bank account's child has its own). */
async function createdEvents(tx: DbOrTx, w: ChartWorld) {
  const rows = await tx
    .select({ id: auditEvents.id })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, w.org.id),
        eq(auditEvents.action, 'finance.account.created'),
      ),
    )
  return rows.length
}

const SITE_INSURANCE = {
  code: '6150',
  name: 'Site insurance',
  class: 'expense',
  subtype: 'operating_expense',
} as const

describe('chart access by role', T, () => {
  async function accountsOf(w: ChartWorld) {
    return {
      marketing: await w.row('6100'),
      prep: await w.row('1240'),
    }
  }

  it('lets Accounting view list but refuses every change, in the words of the action', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const { marketing, prep } = await accountsOf(w)
      const role = await createCustomRole(tx, w.org, { permissions: { accounting: ['view'] } })
      const viewer = await createMember(tx, w.org, { role: 'viewer', roleId: role.id })
      const c = w.client(viewer.user).accounting.chart
      expect((await c.list({})).total).toBeGreaterThan(50)
      const denied = { code: 'FORBIDDEN', data: { reason: 'permission' } }
      await expect(c.create(SITE_INSURANCE)).rejects.toMatchObject(denied)
      await expect(
        c.rename({ id: marketing.id, name: 'Adverts', version: 1 }),
      ).rejects.toMatchObject(denied)
      await expect(c.archive({ id: prep.id, version: 1 })).rejects.toMatchObject(denied)
      await expect(c.restore({ id: prep.id, version: 1 })).rejects.toMatchObject(denied)
      await expect(
        c.switch({ id: marketing.id, entityId: w.victoria.id, on: false }),
      ).rejects.toMatchObject(denied)
      expect((await w.stored(marketing.id))?.name).toBe('Marketing')
    }))

  it('refuses the list to a role with no Accounting, in the words of seeing the ledger', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const role = await createCustomRole(tx, w.org, { permissions: { land: ['view'] } })
      const other = await createMember(tx, w.org, { role: 'viewer', roleId: role.id })
      await expect(w.client(other.user).accounting.chart.list({})).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'permission' },
        message: expect.stringContaining('see the ledger'),
      })
    }))

  it('lets a custom role with Accounting edit alone do everything, since edit includes view', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const { marketing, prep } = await accountsOf(w)
      const role = await createCustomRole(tx, w.org, { permissions: { accounting: ['edit'] } })
      const editor = await createMember(tx, w.org, { role: 'viewer', roleId: role.id })
      const c = w.client(editor.user).accounting.chart
      expect((await c.list({ q: '6100' })).total).toBe(1)
      await c.create(SITE_INSURANCE)
      await c.rename({ id: marketing.id, name: 'Adverts', version: 1 })
      await c.archive({ id: prep.id, version: 1 })
      await c.restore({ id: prep.id, version: 2 })
      const off = await c.switch({ id: marketing.id, entityId: w.parkview.id, on: false })
      expect(off.off).toEqual([w.parkview.id])
    }))

  it('names the owner to ask when a company-limited editor changes the chart', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const { marketing, prep } = await accountsOf(w)
      const kemi = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const c = w.client(kemi.user).accounting.chart
      const refusal = {
        code: 'FORBIDDEN',
        message: `The chart is shared by every company. Ask ${w.org.owner.name} (owner) to change it.`,
        data: { reason: 'all_entities_required' },
      }
      await expect(c.create(SITE_INSURANCE)).rejects.toMatchObject(refusal)
      await expect(
        c.rename({ id: marketing.id, name: 'Adverts', version: 1 }),
      ).rejects.toMatchObject(refusal)
      await expect(c.archive({ id: prep.id, version: 1 })).rejects.toMatchObject(refusal)
      await expect(c.restore({ id: prep.id, version: 1 })).rejects.toMatchObject(refusal)
      expect((await w.stored(marketing.id))?.name).toBe('Marketing')
    }))

  it('refuses a member limited to both projects and companies with the per-company words', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const both = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.victoria.id],
        projectIds: [w.project.id],
      })
      const c = w.client(both.user).accounting.chart
      expect(await c.list({})).toMatchObject({ items: [], total: 0, counts: { active: 0 } })
      await expect(
        c.switch({ id: await w.accountId('6100'), entityId: w.victoria.id, on: false }),
      ).rejects.toMatchObject({ data: { reason: 'company_level_required' } })
      await expect(c.create(SITE_INSURANCE)).rejects.toMatchObject({
        data: { reason: 'company_level_required' },
      })
    }))

  it('sets nothing up when a project-limited member opens a new organization’s chart', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const entity = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
      const project = await createProject(tx, org, { entityId: entity.id })
      const halima = await createMember(tx, org, { role: 'finance', projectIds: [project.id] })
      const page = await clientAs(tx, halima.user).client.accounting.chart.list({})
      expect(page).toMatchObject({ items: [], total: 0, setUpNow: false })
      const charts = await tx
        .select()
        .from(ledgerCharts)
        .where(eq(ledgerCharts.organizationId, org.id))
      expect(charts).toEqual([])
    }))

  it('sets the chart up for a company-limited first reader and shows only their company', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
      const parkview = await createEntity(tx, org, { name: 'Parkview Homes Ltd' })
      await bankAccount(tx, org, victoria.id)
      const kemi = await createMember(tx, org, { role: 'finance', entityIds: [parkview.id] })
      const page = await clientAs(tx, kemi.user).client.accounting.chart.list({ q: '1100' })
      expect(page.setUpNow).toBe(true)
      expect(page.items.map((a) => a.code)).toEqual(['1100'])
      expect(page.items[0]?.off).toEqual([])
    }))
})

describe('chart scope and the flag', T, () => {
  it('answers not found for an archived company in list and switch', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      await archiveEntityRow(tx, w.parkview)
      const c = w.client().accounting.chart
      await expect(c.list({ entityId: w.parkview.id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        c.switch({ id: await w.accountId('6100'), entityId: w.parkview.id, on: false }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('answers not found for a company id that is no company at all', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const nobody = '01936f1e-8b2a-7c3d-9e4f-0000000000ff'
      const c = w.client().accounting.chart
      await expect(c.list({ entityId: nobody })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        c.switch({ id: nobody, entityId: w.victoria.id, on: false }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(c.archive({ id: nobody, version: 1 })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(c.rename({ id: nobody, name: 'Anything', version: 1 })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))

  it('keeps another organization’s company out of a switch on my own account, changing nothing', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const mine = await createOrganization(tx)
      await createEntity(tx, mine, { name: 'Lekki Homes Ltd' })
      const c = clientAs(tx, mine.owner).client.accounting.chart
      const own = (await c.list({ q: '6100' })).items[0]
      expect(own).toBeDefined()
      await expect(
        c.switch({ id: own?.id ?? '', entityId: w.victoria.id, on: false }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect((await c.list({ q: '6100' })).items[0]?.off).toEqual([])
    }))

  it('lets two organizations hold the same code, each seeing only their own account', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      await w.client().accounting.chart.create(SITE_INSURANCE)
      const other = await createOrganization(tx)
      await createEntity(tx, other, { name: 'Lekki Homes Ltd' })
      const c = clientAs(tx, other.owner).client.accounting.chart
      expect((await c.list({ q: '6150' })).total).toBe(0)
      expect(await c.create(SITE_INSURANCE)).toMatchObject({ code: '6150', version: 1 })
    }))

  it('writes nothing when Accounting is off, and still serves another organization', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.ledger', enabled: false })
      await expect(w.client().accounting.chart.create(SITE_INSURANCE)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      const [none] = await tx
        .select({ id: ledgerAccounts.id })
        .from(ledgerAccounts)
        .where(and(eq(ledgerAccounts.organizationId, w.org.id), eq(ledgerAccounts.code, '6150')))
      expect(none).toBeUndefined()
      const other = await createOrganization(tx)
      await createEntity(tx, other, { name: 'Lekki Homes Ltd' })
      const page = await clientAs(tx, other.owner).client.accounting.chart.list({})
      expect(page.setUpNow).toBe(true)
    }))
})

describe('adding an account: refusals', T, () => {
  const bad = (input: Record<string, unknown>) => ({ ...SITE_INSURANCE, ...input })

  it('refuses names that are too short, too long, blank or hiding characters', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const c = w.client().accounting.chart
      const issues = (message: string) => ({
        code: 'BAD_REQUEST',
        data: { issues: [expect.objectContaining({ message })] },
      })
      await expect(c.create(bad({ name: 'X'.repeat(81) }))).rejects.toMatchObject(
        issues('Keep the name under 80 characters'),
      )
      await expect(c.create(bad({ name: ' a ' }))).rejects.toMatchObject(
        issues('Enter the account name'),
      )
      await expect(c.create(bad({ name: '    ' }))).rejects.toMatchObject(
        issues('Enter the account name'),
      )
      await expect(c.create(bad({ name: 'Site\u202Einsurance' }))).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      })
    }))

  it('takes a name of exactly 80 and exactly 2 characters', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const c = w.client().accounting.chart
      const long = await c.create(bad({ code: '6151', name: 'N'.repeat(80) }))
      expect(long.name).toHaveLength(80)
      expect(await c.create(bad({ code: '6152', name: 'Ab' }))).toMatchObject({ name: 'Ab' })
    }))

  it('says which class a code belongs to, whichever class was picked', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const c = w.client().accounting.chart
      const other = bad({ code: '3150', class: 'asset', subtype: 'bank' })
      await expect(c.create(other)).rejects.toMatchObject({
        code: 'CONFLICT',
        message: 'Codes starting 3 are equity. Pick Equity or another code.',
        data: { reason: 'code_range' },
      })
      await expect(c.create(bad({ code: '1150', class: 'expense' }))).rejects.toMatchObject({
        message: 'Codes starting 1 are assets. Pick Assets or another code.',
      })
      await expect(
        c.create(bad({ code: '7150', class: 'liability', subtype: 'payable' })),
      ).rejects.toMatchObject({
        message: 'Codes starting 7 are costs. Pick Costs or another code.',
      })
    }))

  it('refuses codes outside four digits, 1 to 8, and unknown fields, creating nothing', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const c = w.client().accounting.chart
      const before = (await c.list({ show: 'all' })).total
      for (const code of ['0150', '9150', '61500', '61 50', '6O50', '６１５０', '']) {
        await expect(c.create(bad({ code })), code).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      }
      await expect(c.create(bad({ organizationId: w.org.id }))).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      })
      expect((await c.list({ show: 'all' })).total).toBe(before)
    }))

  it('reads a code taken by an archived account by name, and checks the range first', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const c = w.client().accounting.chart
      const prep = await w.row('1240')
      await c.archive({ id: prep.id, version: 1 })
      await expect(
        c.create(bad({ code: '1240', class: 'asset', subtype: 'prepayment' })),
      ).rejects.toMatchObject({
        message: `Code 1240 is already used by ${prep.name}.`,
        data: { reason: 'code_taken' },
      })
      await expect(
        c.create(bad({ code: '6100', class: 'income', subtype: 'other_income' })),
      ).rejects.toMatchObject({ data: { reason: 'code_range' } })
    }))

  it('leaves no account and no audit event behind when a create is refused', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const c = w.client().accounting.chart
      const before = await createdEvents(tx, w)
      await expect(c.create(bad({ code: '6100' }))).rejects.toMatchObject({ code: 'CONFLICT' })
      expect(await createdEvents(tx, w)).toBe(before)
    }))

  it('adds the account on in every company, an archived one too, so restoring it needs nothing', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const third = await createEntity(tx, w.org, { name: 'Zenith Land Ltd' })
      await archiveEntityRow(tx, third)
      const made = await w.client().accounting.chart.create(SITE_INSURANCE)
      expect(made.off).toEqual([])
      for (const id of [w.victoria.id, w.parkview.id, third.id]) {
        expect(await w.activation(made.id, id)).toBe(true)
      }
      expect(await w.events(made.id)).toMatchObject([{ metadata: { companies: 3 } }])
    }))
})

describe('creating an intercompany account (Finance slice 5, owner Q10)', T, () => {
  it('makes it need the other company on every line, and says so in its audit', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const made = await w.client().accounting.chart.create({
        code: '1720',
        name: 'Due from group companies, loans',
        class: 'asset',
        subtype: 'intercompany_receivable',
      })
      const [row] = await tx
        .select({ required: ledgerAccounts.requiredDimensions })
        .from(ledgerAccounts)
        .where(eq(ledgerAccounts.id, made.id))
      expect(row?.required).toEqual(['counterparty_entity'])
      expect(await w.events(made.id)).toMatchObject([
        { after: { requiredDimensions: ['counterparty_entity'] } },
      ])
    }))
})

describe('renaming: refusals and repeats', T, () => {
  it('says to use Bank accounts for a bank account’s own ledger account, in those words', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const wema = await w.row('1100-01')
      await expect(
        w.client().accounting.chart.rename({ id: wema.id, name: 'Wema', version: wema.version }),
      ).rejects.toMatchObject({
        message:
          'This account belongs to a bank account. Change the bank account in Bank accounts instead.',
        data: { reason: 'bank_account' },
      })
      expect((await w.events(wema.id)).map((e) => e.action)).toEqual(['finance.account.created'])
    }))

  it('reads a stale version before the bank account rule', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const wema = await w.row('1100-01')
      await expect(
        w.client().accounting.chart.rename({ id: wema.id, name: 'Wema', version: 9 }),
      ).rejects.toMatchObject({
        message: 'Someone changed this account. Check it and try again.',
        data: { reason: 'stale' },
      })
    }))

  it('treats the same name, even padded, as a no-op: no new version, no audit', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const marketing = await w.row('6100')
      const c = w.client().accounting.chart
      const same = await c.rename({ id: marketing.id, name: '  Marketing ', version: 1 })
      expect(same.version).toBe(1)
      expect(await w.events(marketing.id)).toEqual([])
    }))

  it('renames an account that is archived and a role account, each audited', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const c = w.client().accounting.chart
      const held = await w.row('2200')
      const renamed = await c.rename({ id: held.id, name: 'Buyer deposits', version: 1 })
      expect(renamed).toMatchObject({ name: 'Buyer deposits', roles: ['contract_liability'] })
      const marketing = await w.row('6100')
      await c.archive({ id: marketing.id, version: 1 })
      expect(await c.rename({ id: marketing.id, name: 'Adverts', version: 2 })).toMatchObject({
        archived: true,
        name: 'Adverts',
        version: 3,
      })
      expect((await w.events(marketing.id)).map((e) => e.action)).toEqual([
        'finance.account.archived',
        'finance.account.renamed',
      ])
    }))

  it('refuses a rename to an empty or overlong name before looking at the account', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const marketing = await w.row('6100')
      const c = w.client().accounting.chart
      await expect(c.rename({ id: marketing.id, name: '', version: 1 })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      })
      await expect(
        c.rename({ id: marketing.id, name: 'X'.repeat(81), version: 1 }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      await expect(
        c.rename({ id: marketing.id, name: 'Adverts', version: 0 }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))
})

describe('archiving and restoring: refusals and repeats', T, () => {
  it('keeps every account that carries a posting role', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const c = w.client().accounting.chart
      const page = await c.list({ pageSize: 100 })
      const roleAccounts = page.items.filter((a) => a.roles.length > 0)
      expect(roleAccounts.length).toBeGreaterThan(5)
      for (const a of roleAccounts) {
        await expect(c.archive({ id: a.id, version: a.version }), a.code).rejects.toMatchObject({
          code: 'CONFLICT',
          data: { reason: 'role_account' },
          message: expect.stringMatching(/^Vento Real Estate posts .+ here, so it stays\.$/),
        })
      }
    }))

  it('names the first company A to Z that holds a balance, in naira with its grouping', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      await w.balance('6100', '1240', '1234567.89')
      const c = w.client().accounting.chart
      const marketing = await w.row('6100')
      await expect(c.archive({ id: marketing.id, version: 1 })).rejects.toMatchObject({
        message: 'Victoria Gardens Dev. Ltd has ₦1,234,567.89 on this account. Move it first.',
      })
      // The credit side reads the same, without a sign.
      const prep = await w.row('1240')
      await expect(c.archive({ id: prep.id, version: 1 })).rejects.toMatchObject({
        message: 'Victoria Gardens Dev. Ltd has ₦1,234,567.89 on this account. Move it first.',
      })
    }))

  it('reads a one-kobo balance, and lets an account that nets to zero go', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const c = w.client().accounting.chart
      await w.balance('6100', '1240', '0.01')
      const marketing = await w.row('6100')
      await expect(c.archive({ id: marketing.id, version: 1 })).rejects.toMatchObject({
        message: 'Victoria Gardens Dev. Ltd has ₦0.01 on this account. Move it first.',
      })
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [dr(await w.accountId('1240'), '0.01'), cr(await w.accountId('6100'), '0.01')],
      })
      expect((await c.archive({ id: marketing.id, version: 1 })).archived).toBe(true)
    }))

  it('checks the bank account rule before the balance, in the bank’s words', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [
          dr(await w.accountId('1100-01'), '500.00', { collectionAccountId: w.wema }),
          cr(await w.accountId('6100'), '500.00'),
        ],
      })
      const wema = await w.row('1100-01')
      await expect(
        w.client().accounting.chart.archive({ id: wema.id, version: wema.version }),
      ).rejects.toMatchObject({
        message: 'Wema Bank ··6789 keeps its own ledger account while the bank account exists.',
        data: { reason: 'bank_account' },
      })
    }))

  it('refuses a stale version on a change still to make, and returns a repeat as it is', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const prep = await w.row('1240')
      const c = w.client().accounting.chart
      const stale = { code: 'CONFLICT', data: { reason: 'stale' } }
      await expect(c.archive({ id: prep.id, version: 5 })).rejects.toMatchObject(stale)
      await c.archive({ id: prep.id, version: 1 })
      await expect(c.restore({ id: prep.id, version: 1 })).rejects.toMatchObject(stale)
      // A retry of the archive that landed: the row, not a refusal (the sheet's request repeated).
      expect(await c.archive({ id: prep.id, version: 1 })).toMatchObject({ archived: true })
    }))

  it('leaves no trace on a repeat archive, restore, rename or switch', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const prep = await w.row('1240')
      const c = w.client().accounting.chart
      await c.restore({ id: prep.id, version: 1 })
      await c.archive({ id: prep.id, version: 1 })
      await c.archive({ id: prep.id, version: 2 })
      await c.restore({ id: prep.id, version: 2 })
      await c.restore({ id: prep.id, version: 3 })
      await c.switch({ id: prep.id, entityId: w.victoria.id, on: true })
      await c.switch({ id: prep.id, entityId: w.victoria.id, on: false })
      await c.switch({ id: prep.id, entityId: w.victoria.id, on: false })
      expect((await w.events(prep.id)).map((e) => e.action)).toEqual([
        'finance.account.archived',
        'finance.account.restored',
        'finance.account.switched_off',
      ])
      expect((await w.row('1240')).version).toBe(3)
    }))

  it('records who and what changed before and after on archive and restore', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const prep = await w.row('1240')
      const c = w.client().accounting.chart
      await c.archive({ id: prep.id, version: 1 })
      await c.restore({ id: prep.id, version: 2 })
      expect(await w.events(prep.id)).toMatchObject([
        {
          before: { archived: false },
          after: { archived: true },
          label: expect.stringMatching(/^1240 /),
        },
        { before: { archived: true }, after: { archived: false } },
      ])
      const stored = await w.stored(prep.id)
      expect(stored?.archivedAt).toBeNull()
    }))

  it('refuses to restore an archived bank account’s own ledger account', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const wema = await w.row('1100-01')
      await tx.execute(sql`update ledger_accounts set archived_at = now(), archived_by_user_id = ${w.org.owner.id},
        version = version + 1 where id = ${wema.id}`)
      await expect(
        w.client().accounting.chart.restore({ id: wema.id, version: wema.version + 1 }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'bank_account' } })
    }))
})

describe('switching: refusals and repeats', T, () => {
  it('keeps a role account on in every company, in the role’s words', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const held = await w.row('2200')
      const c = w.client().accounting.chart
      for (const entityId of [w.victoria.id, w.parkview.id]) {
        await expect(c.switch({ id: held.id, entityId, on: false })).rejects.toMatchObject({
          message: 'Vento Real Estate posts buyer money held here, so it stays.',
          data: { reason: 'role_account' },
        })
      }
      expect((await w.row('2200')).off).toEqual([])
    }))

  it('names the company and amount when a balance keeps the account on', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      await w.balance('6100', '1240', '1250000.00')
      const marketing = await w.row('6100')
      await expect(
        w
          .client()
          .accounting.chart.switch({ id: marketing.id, entityId: w.victoria.id, on: false }),
      ).rejects.toMatchObject({
        message: 'Victoria Gardens Dev. Ltd has ₦1,250,000.00 on this account. Move it first.',
        data: { reason: 'has_balance' },
      })
    }))

  it('refuses switching a bank account’s own ledger account off in its company, in the bank’s words', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const wema = await w.row('1100-01')
      const c = w.client().accounting.chart
      await expect(
        c.switch({ id: wema.id, entityId: w.victoria.id, on: false }),
      ).rejects.toMatchObject({
        message: 'Wema Bank ··6789 keeps its own ledger account while the bank account exists.',
        data: { reason: 'bank_account' },
      })
      // Already on: switching on is a quiet no-op.
      expect((await c.switch({ id: wema.id, entityId: w.victoria.id, on: true })).version).toBe(
        wema.version,
      )
      expect((await w.events(wema.id)).map((e) => e.action)).toEqual(['finance.account.created'])
    }))

  it('turns an archived account off and on without touching its archive', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const prep = await w.row('1240')
      const c = w.client().accounting.chart
      await c.archive({ id: prep.id, version: 1 })
      const off = await c.switch({ id: prep.id, entityId: w.parkview.id, on: false })
      expect(off).toMatchObject({ archived: true, version: 2 })
      expect(off.off).toEqual([w.parkview.id])
    }))

  it('records the company on the switch events, before and after', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const prep = await w.row('1240')
      await w.client().accounting.chart.switch({ id: prep.id, entityId: w.parkview.id, on: false })
      expect(await w.events(prep.id)).toMatchObject([
        {
          action: 'finance.account.switched_off',
          before: { on: true },
          after: { on: false },
          metadata: { entityId: w.parkview.id, companyName: 'Parkview Homes Ltd' },
        },
      ])
    }))
})

describe('listing the chart', T, () => {
  it('pages by code with no overlap, and says nothing is past the last page', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const c = w.client().accounting.chart
      const all = await c.list({ pageSize: 100 })
      const seen: string[] = []
      for (let page = 1; page <= Math.ceil(all.total / 20); page++) {
        const part = await c.list({ page, pageSize: 20 })
        expect(part.total).toBe(all.total)
        seen.push(...part.items.map((a) => a.code))
      }
      expect(seen).toEqual(all.items.map((a) => a.code))
      expect(seen).toEqual([...seen].sort())
      const past = await c.list({ page: 99, pageSize: 20 })
      expect(past).toMatchObject({ items: [], total: all.total, page: 99 })
    }))

  it('refuses a page of zero, a page size over 100 and a search over 60 characters', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const c = w.client().accounting.chart
      await expect(c.list({ page: 0 })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      await expect(c.list({ pageSize: 101 })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      await expect(c.list({ pageSize: 0 })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      await expect(c.list({ q: 'x'.repeat(61) })).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      expect((await c.list({ pageSize: 100 })).pageSize).toBe(100)
    }))

  it('counts Active and Archived with the search and class applied, and totals by show', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const c = w.client().accounting.chart
      for (const code of ['6100', '6200']) {
        const row = await w.row(code)
        await c.archive({ id: row.id, version: row.version })
      }
      const costs = await c.list({ class: 'expense', show: 'all', pageSize: 100 })
      const everyCost = costs.items.length
      expect(costs.counts.archived).toBe(2)
      expect(costs.total).toBe(costs.counts.active + 2)
      expect(costs.items).toHaveLength(everyCost)
      const active = await c.list({ class: 'expense', show: 'active', pageSize: 100 })
      expect(active.total).toBe(costs.counts.active)
      expect(active.counts).toEqual(costs.counts)
      const none = await c.list({ class: 'income', q: '6100', show: 'all' })
      expect(none).toMatchObject({ total: 0, counts: { active: 0, archived: 0 } })
    }))

  it('matches a code by its start and a name anywhere, ignoring case and padding', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const c = w.client().accounting.chart
      const byCode = await c.list({ q: '61' })
      expect(byCode.items.every((a) => a.code.startsWith('61') || /61/i.test(a.name))).toBe(true)
      expect(byCode.items.map((a) => a.code)).toContain('6100')
      const byName = await c.list({ q: '  MARKET ' })
      expect(byName.items.map((a) => a.code)).toContain('6100')
      expect((await c.list({ q: '_' })).total).toBe(0)
      expect((await c.list({ q: '\\' })).total).toBe(0)
    }))

  it('shows each account’s activations only for the company chosen', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const marketing = await w.row('6100')
      await w.client().accounting.chart.switch({
        id: marketing.id,
        entityId: w.parkview.id,
        on: false,
      })
      const page = await w.client().accounting.chart.list({ q: '6100', entityId: w.parkview.id })
      expect(page.items[0]?.off).toEqual([w.parkview.id])
      const victoria = await w.client().accounting.chart.list({ entityId: w.victoria.id })
      expect(victoria.items.some((a) => a.code === '1100-02')).toBe(false)
      expect(victoria.items.some((a) => a.code === '1100-01')).toBe(true)
    }))

  it('reports hasLines for an account used in any company, and not for an unused one', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      await w.balance('6100', '1240', '10.00')
      expect((await w.row('6100')).hasLines).toBe(true)
      expect((await w.row('6200')).hasLines).toBe(false)
    }))
})

describe('the first read sets the ledger up', T, () => {
  it('copies the chart once, audits it once and adds a bank account’s child under its parent', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
      await bankAccount(tx, org, victoria.id)
      const c = clientAs(tx, org.owner).client.accounting.chart
      const first = await c.list({ q: '1100' })
      const second = await c.list({ q: '1100' })
      expect([first.setUpNow, second.setUpNow]).toEqual([true, false])
      expect(first.items.map((a) => a.code)).toEqual(['1100', '1100-01'])
      expect(second.items.map((a) => a.id)).toEqual(first.items.map((a) => a.id))
      const created = await tx
        .select({ id: auditEvents.id })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, org.id),
            eq(auditEvents.action, 'finance.chart.created'),
          ),
        )
      expect(created).toHaveLength(1)
    }))

  it('switches a company added later on at the next read, with a bank account added too', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const c = w.client().accounting.chart
      const later = await createEntity(tx, w.org, { name: 'Zenith Land Ltd' })
      await bankAccount(tx, w.org, later.id, { bankName: 'Zenith Bank', number: '1122334455' })
      const page = await c.list({ q: '6100' })
      expect(page.setUpNow).toBe(false)
      expect(await w.activation(page.items[0]?.id ?? '', later.id)).toBe(true)
      const banks = await c.list({ q: '1100' })
      expect(banks.items.map((a) => a.code)).toEqual(['1100', '1100-01', '1100-02', '1100-03'])
    }))

  it('turns a new company on for an account created before it existed, at its first read', () =>
    withRollback(async (tx) => {
      const w = await chartWorld(tx)
      const c = w.client().accounting.chart
      const made = await c.create(SITE_INSURANCE)
      const later = await createEntity(tx, w.org, { name: 'Zenith Land Ltd' })
      const page = await c.list({ q: '6150' })
      expect(page.items[0]?.id).toBe(made.id)
      expect(await w.activation(made.id, later.id)).toBe(true)
    }))

  it('returns an empty chart, not a failure, for an organization with no company yet', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const page = await clientAs(tx, org.owner).client.accounting.chart.list({})
      expect(page.total).toBe(page.counts.active)
      expect(page.items.every((a) => a.off.length === 0)).toBe(true)
    }))
})
