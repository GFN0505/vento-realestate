import { ACCOUNT_SUBTYPE_CLASS, CHART_TEMPLATE, CHART_TEMPLATE_VERSION } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { ledgerAccounts, ledgerCharts, ledgerPostingRoles } from '@/db/schema'
import { recordAudit, recordAudits } from '@/modules/audit/audit.service'
import { addBankChildren } from './bank-children'

// Ledger ready (Finance slice 2 plan §5, decision 0059): the first Accounting read copies the
// Vento template into the organization's chart; every read after switches the chart on in any
// company that is new since, and gives any bank account without one its own ledger account. It
// runs in the caller's transaction. Nothing here posts.

/** Who opened Accounting (or the seed): written on the chart and its audit event. */
export type LedgerActor = { organizationId: string; userId: string | null; name: string }

type SetupState = { has_chart: boolean; companies: number; banks: number; gaps: boolean }

/**
 * One query when there is nothing to do: the chart exists, every live company has its books row
 * and every ordinary account on or off in it, and every bank account in a live company has its
 * ledger account.
 */
async function setupState(tx: DbOrTx, organizationId: string): Promise<SetupState> {
  const result = await tx.execute<SetupState>(sql`
    select
      exists (select 1 from ledger_charts c where c.organization_id = ${organizationId}) as has_chart,
      (select count(*)::int from entities e
        where e.organization_id = ${organizationId} and e.archived_at is null
          and not exists (select 1 from books_settings b
            where b.organization_id = e.organization_id and b.entity_id = e.id)) as companies,
      (select count(*)::int from collection_accounts ca
        join entities e on e.organization_id = ca.organization_id and e.id = ca.entity_id
        where ca.organization_id = ${organizationId} and e.archived_at is null
          and not exists (select 1 from ledger_accounts a
            where a.organization_id = ca.organization_id and a.collection_account_id = ca.id)) as banks,
      -- An account added while a company was being set up (or restored) can lack its row there.
      -- Counted, not probed pair by pair: each company has one row per ordinary account and one
      -- per bank account of its own, so fewer rows than that is a gap (index-only counts).
      exists (
        with ordinary as (select count(*) as n from ledger_accounts a
          where a.organization_id = ${organizationId} and a.collection_account_id is null)
        select 1 from entities e, ordinary
        where e.organization_id = ${organizationId} and e.archived_at is null
          and (select count(*) from ledger_account_companies c
            where c.organization_id = e.organization_id and c.entity_id = e.id)
            < ordinary.n + (select count(*) from ledger_accounts b
              where b.organization_id = e.organization_id and b.entity_id = e.id)) as gaps
  `)
  const row = result.rows[0]
  if (!row) throw new Error('ledger setup state returned nothing')
  return row
}

/**
 * Copies template v1 once. The chart row is the lock: a concurrent first open waits on it and
 * then finds the chart made (`on conflict do nothing` returns nothing to the loser).
 */
async function copyTemplate(tx: DbOrTx, actor: LedgerActor): Promise<boolean> {
  const { organizationId, userId } = actor
  const [won] = await tx
    .insert(ledgerCharts)
    .values({ organizationId, templateVersion: CHART_TEMPLATE_VERSION, createdByUserId: userId })
    .onConflictDoNothing()
    .returning({ organizationId: ledgerCharts.organizationId })
  if (!won) return false
  const accounts = await tx
    .insert(ledgerAccounts)
    .values(
      CHART_TEMPLATE.map((t) => ({
        organizationId,
        code: t.code,
        name: t.name,
        class: ACCOUNT_SUBTYPE_CLASS[t.subtype],
        subtype: t.subtype,
        isControl: t.isControl ?? false,
        revalues: t.revalues ?? false,
        requiredDimensions: [...(t.requiredDimensions ?? [])],
        fromTemplate: true,
        createdByUserId: userId,
      })),
    )
    .returning({ id: ledgerAccounts.id, code: ledgerAccounts.code })
  const idByCode = new Map(accounts.map((a) => [a.code, a.id]))
  const roles = CHART_TEMPLATE.flatMap((t) =>
    (t.roles ?? []).map((role) => ({
      organizationId,
      role,
      accountId: idByCode.get(t.code) ?? '',
    })),
  )
  await tx.insert(ledgerPostingRoles).values(roles)
  await recordAudit(tx, {
    organizationId,
    action: 'finance.chart.created',
    actor: { userId, name: actor.name },
    target: { type: 'organization', id: organizationId },
    metadata: { templateVersion: CHART_TEMPLATE_VERSION, accounts: accounts.length },
  })
  return true
}

/**
 * Every live company gets each ordinary account it lacks switched on (bank accounts' own ledger
 * accounts excepted: each is on only in its own company); a company without a books row also gets
 * an empty one, which marks it as set up. Filling every live company, not only new ones, closes a
 * create racing a company's setup and a company restored after an account was added. Archived
 * accounts get their row too, so restoring one needs no switching on. Idempotent and safe to
 * race: both inserts skip what exists, and only the transaction whose books row lands writes the
 * company's `finance.account.switched_on` event (one per company, with the count).
 */
async function switchOnNewCompanies(tx: DbOrTx, actor: LedgerActor): Promise<void> {
  const { organizationId } = actor
  const activations = await tx.execute<{ entity_id: string; accounts: number }>(sql`
    with added as (
      insert into ledger_account_companies (organization_id, entity_id, account_id)
      select e.organization_id, e.id, a.id
      from entities e
      join ledger_accounts a on a.organization_id = e.organization_id
        and a.collection_account_id is null
      where e.organization_id = ${organizationId} and e.archived_at is null
      on conflict do nothing
      returning entity_id
    )
    select entity_id, count(*)::int as accounts from added group by entity_id
  `)
  const books = await tx.execute<{ id: string; name: string }>(sql`
    with added as (
      insert into books_settings (organization_id, entity_id)
      select e.organization_id, e.id from entities e
      where e.organization_id = ${organizationId} and e.archived_at is null
      on conflict do nothing
      returning entity_id
    )
    select e.id, e.name from added
    join entities e on e.organization_id = ${organizationId} and e.id = added.entity_id
    order by e.name, e.id
  `)
  if (books.rows.length === 0) return
  const counts = new Map(activations.rows.map((r) => [r.entity_id, r.accounts]))
  await recordAudits(
    tx,
    books.rows.map((company) => ({
      organizationId,
      action: 'finance.account.switched_on' as const,
      actor: { userId: actor.userId, name: actor.name },
      target: { type: 'entity', id: company.id, label: company.name },
      metadata: { company: company.name, accounts: counts.get(company.id) ?? 0 },
    })),
  )
}

/**
 * Makes the organization's ledger ready: the chart (first time), new companies, new bank
 * accounts. `setUpNow` is true only for the call that copied the template, so the chart page can
 * say so once.
 */
export async function ensureLedgerReady(
  tx: DbOrTx,
  actor: LedgerActor,
): Promise<{ setUpNow: boolean }> {
  const state = await setupState(tx, actor.organizationId)
  if (state.has_chart && state.companies === 0 && state.banks === 0 && !state.gaps) {
    return { setUpNow: false }
  }
  const setUpNow = !state.has_chart && (await copyTemplate(tx, actor))
  await switchOnNewCompanies(tx, actor)
  await addBankChildren(tx, actor)
  return { setUpNow }
}
