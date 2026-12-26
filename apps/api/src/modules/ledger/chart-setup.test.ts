import { CHART_TEMPLATE, CHART_TEMPLATE_VERSION, POSTING_ROLES } from '@vento/shared'
import { and, asc, eq, isNotNull, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { db } from '@/db/client'
import {
  auditEvents,
  booksSettings,
  ledgerAccountCompanies,
  ledgerAccounts,
  ledgerCharts,
  ledgerPostingRoles,
} from '@/db/schema'
import { countingDb } from '@/test/counting-db'
import { uniqueSuffix, withRollback } from '@/test/db'
import { archiveEntityRow, createEntity, createOrganization, type TestOrg } from '@/test/factories'
import { ensureLedgerReady } from './chart-setup'
import { bankAccount } from './ledger.test-world'

// Ledger ready (plan §5 and §9, "Chart service and setup"): the template copied once, companies
// switched on as they come, every bank account given its own ledger account.

const actor = (org: TestOrg) => ({
  organizationId: org.id,
  userId: org.owner.id,
  name: org.owner.name,
})

const accountsOf = (tx: DbOrTx, org: TestOrg) =>
  tx
    .select()
    .from(ledgerAccounts)
    .where(eq(ledgerAccounts.organizationId, org.id))
    .orderBy(asc(ledgerAccounts.code))

const onIn = async (tx: DbOrTx, org: TestOrg, entityId: string) =>
  (
    await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(ledgerAccountCompanies)
      .where(
        and(
          eq(ledgerAccountCompanies.organizationId, org.id),
          eq(ledgerAccountCompanies.entityId, entityId),
        ),
      )
  )[0]?.n

const chartEvents = (tx: DbOrTx, org: TestOrg) =>
  tx
    .select()
    .from(auditEvents)
    .where(
      and(eq(auditEvents.organizationId, org.id), eq(auditEvents.action, 'finance.chart.created')),
    )

describe('ensureLedgerReady', () => {
  it('copies the template once, with its roles, and says so only the first time', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const company = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
      expect(await ensureLedgerReady(tx, actor(org))).toEqual({ setUpNow: true })
      expect(await ensureLedgerReady(tx, actor(org))).toEqual({ setUpNow: false })
      const accounts = await accountsOf(tx, org)
      expect(accounts.map((a) => a.code)).toEqual(CHART_TEMPLATE.map((t) => t.code).sort())
      expect(accounts.every((a) => a.fromTemplate && a.createdByUserId === org.owner.id)).toBe(true)
      expect(accounts.find((a) => a.code === '2200')).toMatchObject({
        class: 'liability',
        subtype: 'contract_liability',
        isControl: true,
        revalues: false,
        requiredDimensions: ['subscription'],
      })
      const roles = await tx
        .select()
        .from(ledgerPostingRoles)
        .where(eq(ledgerPostingRoles.organizationId, org.id))
      expect(roles.map((r) => r.role).sort()).toEqual([...POSTING_ROLES].sort())
      const [chart] = await tx
        .select()
        .from(ledgerCharts)
        .where(eq(ledgerCharts.organizationId, org.id))
      expect(chart?.templateVersion).toBe(CHART_TEMPLATE_VERSION)
      const events = await chartEvents(tx, org)
      expect(events).toHaveLength(1)
      expect(events[0]?.metadata).toEqual({
        templateVersion: CHART_TEMPLATE_VERSION,
        accounts: CHART_TEMPLATE.length,
      })
      expect(await onIn(tx, org, company.id)).toBe(CHART_TEMPLATE.length)
    }))

  it('switches the chart on in a company added later, with an empty books row, never an archived one', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await ensureLedgerReady(tx, actor(org))
      const later = await createEntity(tx, org, { name: 'Lekki Pearl Ltd' })
      const gone = await createEntity(tx, org, { name: 'Old SPV Ltd' })
      await archiveEntityRow(tx, gone, org.owner)
      await ensureLedgerReady(tx, actor(org))
      expect(await onIn(tx, org, later.id)).toBe(CHART_TEMPLATE.length)
      expect(await onIn(tx, org, gone.id)).toBe(0)
      const books = await tx
        .select()
        .from(booksSettings)
        .where(eq(booksSettings.organizationId, org.id))
      expect(books).toEqual([
        expect.objectContaining({
          entityId: later.id,
          ledgerStartOn: null,
          openingSentAt: null,
          startedAt: null,
          lockedThrough: null,
        }),
      ])
    }))

  it('gives every bank account its own account under 1100 or 1150, on only in its company', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const vg = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
      const pv = await createEntity(tx, org, { name: 'Parkview Homes Ltd' })
      const wema = await bankAccount(tx, org, vg.id)
      const gbp = await bankAccount(tx, org, pv.id, {
        bankName: 'Access Bank UK',
        number: 'GB29NWBK60161331926819',
        currency: 'GBP',
      })
      const closed = await bankAccount(tx, org, vg.id, { bankName: 'GTBank', number: '0011223344' })
      await tx.execute(sql`update collection_accounts set archived_at = now(),
        archived_by_user_id = ${org.owner.id} where id = ${closed}`)
      await ensureLedgerReady(tx, actor(org))
      const children = (await accountsOf(tx, org)).filter((a) => a.collectionAccountId)
      const parent = (code: string) => children.find((c) => c.code === code)?.parentId
      expect(
        children.map((c) => [c.code, c.name, c.currency, c.revalues, c.collectionAccountId]),
      ).toEqual([
        ['1100-01', 'Wema Bank ··6789', null, false, wema],
        ['1100-02', 'GTBank ··3344', null, false, closed],
        ['1150-01', 'Access Bank UK ··6819', 'GBP', true, gbp],
      ])
      const byCode = new Map((await accountsOf(tx, org)).map((a) => [a.code, a.id]))
      expect(parent('1100-01')).toBe(byCode.get('1100'))
      expect(parent('1150-01')).toBe(byCode.get('1150'))
      expect(children.every((c) => c.requiredDimensions.join() === 'bank_account')).toBe(true)
      expect(await onIn(tx, org, vg.id)).toBe(CHART_TEMPLATE.length + 2)
      expect(await onIn(tx, org, pv.id)).toBe(CHART_TEMPLATE.length + 1)
    }))

  it('numbers a bank account added later after the last child, at the next open', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const vg = await createEntity(tx, org)
      await bankAccount(tx, org, vg.id)
      await ensureLedgerReady(tx, actor(org))
      const added = await bankAccount(tx, org, vg.id, {
        bankName: 'Zenith Bank',
        number: '1234500009',
      })
      expect(await ensureLedgerReady(tx, actor(org))).toEqual({ setUpNow: false })
      const [child] = await tx
        .select()
        .from(ledgerAccounts)
        .where(
          and(
            eq(ledgerAccounts.organizationId, org.id),
            eq(ledgerAccounts.collectionAccountId, added),
          ),
        )
      expect(child).toMatchObject({ code: '1100-02', name: 'Zenith Bank ··0009', entityId: vg.id })
    }))

  it('audits each company switched on, with its count, and each bank account given an account', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const vg = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
      await ensureLedgerReady(tx, actor(org))
      const later = await createEntity(tx, org, { name: 'Lekki Pearl Ltd' })
      const wema = await bankAccount(tx, org, later.id)
      await ensureLedgerReady(tx, actor(org))
      await ensureLedgerReady(tx, actor(org))
      const events = (action: 'finance.account.switched_on' | 'finance.account.created') =>
        tx
          .select()
          .from(auditEvents)
          .where(and(eq(auditEvents.organizationId, org.id), eq(auditEvents.action, action)))
      const switched = await events('finance.account.switched_on')
      expect(switched.map((e) => e.targetId).sort()).toEqual([vg.id, later.id].sort())
      expect(switched.find((e) => e.targetId === later.id)).toMatchObject({
        actorName: org.owner.name,
        targetType: 'entity',
        targetLabel: 'Lekki Pearl Ltd',
        metadata: { company: 'Lekki Pearl Ltd', accounts: CHART_TEMPLATE.length },
      })
      const [child] = await accountsOf(tx, org).then((a) => a.filter((x) => x.collectionAccountId))
      expect(child?.collectionAccountId).toBe(wema)
      expect(await events('finance.account.created')).toEqual([
        expect.objectContaining({
          targetType: 'ledger_account',
          targetId: child?.id,
          targetLabel: '1100-01 Wema Bank ··6789',
          metadata: { bankAccount: true, entityId: later.id },
        }),
      ])
    }))

  it('reads once and writes nothing when the ledger is already ready', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const vg = await createEntity(tx, org)
      await bankAccount(tx, org, vg.id)
      await ensureLedgerReady(tx, actor(org))
      const { db: counted, calls } = countingDb(tx)
      await ensureLedgerReady(counted, actor(org))
      expect(calls).toEqual(['execute'])
    }))

  it('keeps each organization’s chart to itself', () =>
    withRollback(async (tx) => {
      const a = await createOrganization(tx)
      const b = await createOrganization(tx, { name: 'Other Developer Ltd' })
      await ensureLedgerReady(tx, actor(a))
      expect(await accountsOf(tx, b)).toEqual([])
      await ensureLedgerReady(tx, actor(b))
      const roles = await tx
        .select({ org: ledgerPostingRoles.organizationId, account: ledgerAccounts.organizationId })
        .from(ledgerPostingRoles)
        .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerPostingRoles.accountId))
        .where(isNotNull(ledgerPostingRoles.accountId))
      expect(roles.every((r) => r.org === r.account)).toBe(true)
    }))
})

describe('ensureLedgerReady under concurrent first opens', { timeout: 30_000 }, () => {
  it('copies the chart once and audits it once', async () => {
    const org = await createOrganization(db, { name: `Race chart ${uniqueSuffix()}`.slice(0, 80) })
    await createEntity(db, org, { name: 'Victoria Gardens Dev. Ltd' })
    const open = () => db.transaction((tx) => ensureLedgerReady(tx, actor(org)))
    const results = await Promise.all([open(), open(), open()])
    expect(results.filter((r) => r.setUpNow)).toHaveLength(1)
    expect(await accountsOf(db, org)).toHaveLength(CHART_TEMPLATE.length)
    expect(await chartEvents(db, org)).toHaveLength(1)
  })
})
