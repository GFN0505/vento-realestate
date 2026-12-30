import {
  type AccountRow,
  type archiveAccountInput,
  BANK_CHILD_RENAME_MESSAGE,
  bankChildKeptMessage,
  bankChildRestoreMessage,
  CHART_STALE_MESSAGE,
  CLASS_OF_FIRST_DIGIT,
  type CollectionAccountKind,
  type Currency,
  codeRangeMessage,
  codeTakenMessage,
  type createAccountInput,
  hasBalanceMessage,
  INTERCOMPANY_DIMENSIONS,
  INTERCOMPANY_SUBTYPES,
  LEDGER_NOT_SET_UP_MESSAGE,
  moneyText,
  type PostingRole,
  type renameAccountInput,
  roleAccountMessage,
  type switchAccountInput,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { rawAccountLabel } from '@/lib/collection-accounts'
import { conflict, isGuardViolation, isUniqueViolation, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { accountRowOf, assertCompanyInScope, type ChartCtx } from './chart-read'
import { ensureLedgerReady } from './chart-setup'

// Changing the chart (Finance slice 2 plan §4, §6, owner Q2). Every change is audited in its own
// transaction. Lock order, the same everywhere (plan §10): company posting lock → project → buyer →
// sale or refund → books_settings → ledger_charts. Archiving and switching off take the affected
// companies' books rows FOR UPDATE (waiting for postings in flight and holding later ones, since
// the line guard reads accounts without a lock): for an archive, only the companies where the
// account is on (nothing can post where it's off). Then the chart row FOR UPDATE (where role
// mapping serialises), then the account or activation FOR NO KEY UPDATE: inserting an activation
// holds KEY SHARE on its account, and FOR UPDATE would wait on a setup that is itself waiting on
// the chart.

const TARGET = 'ledger_account'
const CODE_UNIQUE = 'ledger_accounts_org_code_unique'

type Locked = {
  id: string
  code: string
  name: string
  version: number
  archived: boolean
  bank: string | null
  role: PostingRole | null
}

const label = (a: { code: string; name: string }) => `${a.code} ${a.name}`

/** Where the account is on: by default the companies an archive must hold. */
const onIn = (organizationId: string, accountId: string) => sql`(
  select c.entity_id from ledger_account_companies c
  where c.organization_id = ${organizationId} and c.account_id = ${accountId}
    and c.switched_off_at is null)`

/**
 * Books rows FOR UPDATE in one order: one company, or (null) every company where the account is
 * on. Returns the companies held.
 */
async function holdCompanies(
  tx: DbOrTx,
  organizationId: string,
  accountId: string,
  entityId: string | null,
): Promise<string[]> {
  const result = await tx.execute<{ entity_id: string }>(sql`
    select entity_id from books_settings
    where organization_id = ${organizationId}
      and entity_id in ${entityId ? sql`(${entityId}::uuid)` : onIn(organizationId, accountId)}
    order by entity_id
    for update
  `)
  return result.rows.map((r) => r.entity_id)
}

/**
 * Switched on somewhere since the books rows were taken (before the account's lock): refuse as
 * stale rather than take a books row after the chart row, out of order. The retry holds it.
 */
async function assertStillHeld(
  tx: DbOrTx,
  organizationId: string,
  accountId: string,
  held: string[],
) {
  const result = await tx.execute<{ entity_id: string }>(sql`
    select b.entity_id from books_settings b
    where b.organization_id = ${organizationId} and b.entity_id in ${onIn(organizationId, accountId)}
  `)
  if (result.rows.some((r) => !held.includes(r.entity_id))) {
    throw conflict('stale', CHART_STALE_MESSAGE)
  }
}

async function holdChart(tx: DbOrTx, organizationId: string) {
  await tx.execute(
    sql`select 1 from ledger_charts where organization_id = ${organizationId} for update`,
  )
}

/** The account, locked for a non-key change, with its bank and first posting role. */
async function lockAccount(tx: DbOrTx, ctx: ChartCtx, id: string): Promise<Locked> {
  const result = await tx.execute<
    Omit<Locked, 'bank'> & {
      bank_kind: CollectionAccountKind | null
      bank_name: string | null
      bank_account_name: string | null
      account_number: string | null
    }
  >(sql`
    select a.id, a.code, a.name, a.version, a.archived_at is not null as archived,
      ca.kind::text as bank_kind, ca.bank_name, ca.account_name as bank_account_name,
      ca.account_number,
      (select r.role::text from ledger_posting_roles r
        where r.organization_id = a.organization_id and r.account_id = a.id
        order by r.role limit 1) as role
    from ledger_accounts a
    left join collection_accounts ca
      on ca.organization_id = a.organization_id and ca.id = a.collection_account_id
    where a.organization_id = ${ctx.organizationId} and a.id = ${id}
    for no key update of a
  `)
  const row = result.rows[0]
  if (!row) throw notFound()
  const { bank_kind, bank_name, bank_account_name, account_number, ...rest } = row
  const bank =
    bank_kind && bank_name !== null && bank_account_name !== null
      ? rawAccountLabel({
          kind: bank_kind,
          bank_name,
          account_name: bank_account_name,
          account_number,
        })
      : null
  return { ...rest, bank }
}

function assertVersion(row: Locked, version: number) {
  if (row.version !== version) throw conflict('stale', CHART_STALE_MESSAGE)
}

type Held = { name: string; ngn: string; currency: Currency | null; amount: string | null }

/**
 * The first company (A–Z, archived ones too) where the account doesn't net to zero: in naira, or
 * in any foreign currency's own amount (a revalued account can be at zero naira and still hold
 * dollars). Read from the lines by company, one index probe each.
 */
async function assertNoBalance(
  tx: DbOrTx,
  organizationId: string,
  accountId: string,
  entityId: string | null,
) {
  const result = await tx.execute<Held>(sql`
    select e.name, t.ngn::text as ngn, f.currency, f.amount::text as amount
    from entities e
    cross join lateral (
      select coalesce(sum(l.debit - l.credit), 0) as ngn from journal_lines l
      where l.organization_id = e.organization_id and l.entity_id = e.id
        and l.account_id = ${accountId}
    ) t
    left join lateral (
      select l.currency, sum(l.currency_amount) as amount from journal_lines l
      where l.organization_id = e.organization_id and l.entity_id = e.id
        and l.account_id = ${accountId} and l.currency <> 'NGN'
      group by l.currency having sum(l.currency_amount) <> 0
      order by l.currency limit 1
    ) f on true
    where e.organization_id = ${organizationId}
      ${entityId ? sql`and e.id = ${entityId}` : sql``}
      and (t.ngn <> 0 or f.amount is not null)
    order by e.name, e.id
    limit 1
  `)
  const held = result.rows[0]
  if (!held) return
  const amount =
    held.ngn !== '0' && held.ngn !== '0.00'
      ? moneyText(held.ngn.replace('-', ''), 'NGN')
      : moneyText((held.amount ?? '0').replace('-', ''), held.currency ?? 'NGN')
  throw conflict('has_balance', hasBalanceMessage(held.name, amount))
}

async function booksRowExists(tx: DbOrTx, organizationId: string, entityId: string) {
  const result = await tx.execute(sql`select 1 from books_settings
    where organization_id = ${organizationId} and entity_id = ${entityId}`)
  return result.rows.length > 0
}

/** The guards say the same as the service, should a race reach them. */
function mapGuards(error: unknown, role: PostingRole | null): never {
  if (isGuardViolation(error, 'ledger_roles_kept')) {
    throw conflict('role_account', roleAccountMessage(role))
  }
  throw error
}

export async function createAccount(
  ctx: ChartCtx,
  input: z.output<typeof createAccountInput>,
): Promise<AccountRow> {
  const expected = CLASS_OF_FIRST_DIGIT[input.code.slice(0, 1)]
  if (expected && expected !== input.class) {
    throw conflict('code_range', codeRangeMessage(input.code, expected))
  }
  const actor = { organizationId: ctx.organizationId, ...actorOf(ctx) }
  try {
    return await ctx.db.transaction(async (tx) => {
      await ensureLedgerReady(tx, actor)
      const used = await tx.execute<{ name: string }>(sql`
        select name from ledger_accounts
        where organization_id = ${ctx.organizationId} and code = ${input.code}
      `)
      if (used.rows[0])
        throw conflict('code_taken', codeTakenMessage(input.code, used.rows[0].name))
      // Intercompany accounts name the company on the other side, as the template's do (v2,
      // decision 0074), so a company's own 1711 can't escape the requirement.
      const required = INTERCOMPANY_SUBTYPES.includes(input.subtype) ? INTERCOMPANY_DIMENSIONS : []
      const dims = sql`array[${sql.join(
        required.map((d) => sql`${d}`),
        sql`, `,
      )}]::ledger_dimension[]`
      const made = await tx.execute<{ id: string }>(sql`
        insert into ledger_accounts (organization_id, code, name, class, subtype,
          required_dimensions, created_by_user_id)
        values (${ctx.organizationId}, ${input.code}, ${input.name}, ${input.class},
          ${input.subtype}, ${dims}, ${ctx.user.id})
        returning id
      `)
      const id = made.rows[0]?.id
      if (!id) throw new Error('ledger account insert returned nothing')
      // On in every company, set up or not and archived ones too (as setup does), so a company
      // set up or restored at the same moment can't miss it.
      const on = await tx.execute(sql`
        insert into ledger_account_companies (organization_id, entity_id, account_id)
        select organization_id, id, ${id} from entities
        where organization_id = ${ctx.organizationId}
      `)
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: 'finance.account.created',
        actor: actorOf(ctx),
        target: { type: TARGET, id, label: label(input) },
        after: {
          name: input.name,
          class: input.class,
          subtype: input.subtype,
          ...(required.length > 0 && { requiredDimensions: [...required] }),
        },
        metadata: { companies: on.rowCount ?? 0 },
      })
      return accountRowOf(tx, ctx, id)
    })
  } catch (error) {
    if (isUniqueViolation(error, CODE_UNIQUE)) {
      throw conflict('code_taken', codeTakenMessage(input.code, null))
    }
    throw error
  }
}

export async function renameAccount(
  ctx: ChartCtx,
  input: z.output<typeof renameAccountInput>,
): Promise<AccountRow> {
  return ctx.db.transaction(async (tx) => {
    const before = await lockAccount(tx, ctx, input.id)
    assertVersion(before, input.version)
    if (before.bank) throw conflict('bank_account', BANK_CHILD_RENAME_MESSAGE)
    if (before.name === input.name) return accountRowOf(tx, ctx, input.id)
    await tx.execute(sql`
      update ledger_accounts set name = ${input.name}, version = version + 1, updated_at = now()
      where organization_id = ${ctx.organizationId} and id = ${input.id}
    `)
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.account.renamed',
      actor: actorOf(ctx),
      target: { type: TARGET, id: input.id, label: label({ code: before.code, name: input.name }) },
      before: { name: before.name },
      after: { name: input.name },
    })
    return accountRowOf(tx, ctx, input.id)
  })
}

/**
 * Archive or restore. Archiving is refused for role accounts, bank accounts' own and balances;
 * restoring a bank account's own is refused too (support restores it). A retry of a change that
 * already landed returns the row, whatever version it carries.
 */
async function setArchived(
  ctx: ChartCtx,
  input: z.output<typeof archiveAccountInput>,
  archive: boolean,
): Promise<AccountRow> {
  let role: PostingRole | null = null
  try {
    return await ctx.db.transaction(async (tx) => {
      const held = archive ? await holdCompanies(tx, ctx.organizationId, input.id, null) : []
      await holdChart(tx, ctx.organizationId)
      const before = await lockAccount(tx, ctx, input.id)
      role = before.role
      if (before.archived === archive) return accountRowOf(tx, ctx, input.id)
      assertVersion(before, input.version)
      if (before.bank) {
        throw conflict(
          'bank_account',
          archive ? bankChildKeptMessage(before.bank) : bankChildRestoreMessage(before.bank),
        )
      }
      if (archive) {
        if (before.role) throw conflict('role_account', roleAccountMessage(before.role))
        await assertStillHeld(tx, ctx.organizationId, input.id, held)
        await assertNoBalance(tx, ctx.organizationId, input.id, null)
      }
      await tx.execute(sql`
        update ledger_accounts set
          archived_at = ${archive ? sql`now()` : null},
          archived_by_user_id = ${archive ? ctx.user.id : null},
          version = version + 1, updated_at = now()
        where organization_id = ${ctx.organizationId} and id = ${input.id}
      `)
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: archive ? 'finance.account.archived' : 'finance.account.restored',
        actor: actorOf(ctx),
        target: { type: TARGET, id: input.id, label: label(before) },
        before: { archived: !archive },
        after: { archived: archive },
      })
      return accountRowOf(tx, ctx, input.id)
    })
  } catch (error) {
    return mapGuards(error, role)
  }
}

export const archiveAccount = (ctx: ChartCtx, input: z.output<typeof archiveAccountInput>) =>
  setArchived(ctx, input, true)

export const restoreAccount = (ctx: ChartCtx, input: z.output<typeof archiveAccountInput>) =>
  setArchived(ctx, input, false)

/**
 * On or off for one company in the member's scope. Idempotent, so Undo is the opposite call.
 * Switching off is refused for role accounts, bank accounts' own and a balance in that company.
 */
export async function switchAccount(
  ctx: ChartCtx,
  input: z.output<typeof switchAccountInput>,
): Promise<AccountRow> {
  let role: PostingRole | null = null
  try {
    return await ctx.db.transaction(async (tx) => {
      const company = await assertCompanyInScope(tx, ctx, input.entityId)
      if (!input.on) {
        await holdCompanies(tx, ctx.organizationId, input.id, input.entityId)
        await holdChart(tx, ctx.organizationId)
      }
      const account = await lockAccount(tx, ctx, input.id)
      role = account.role
      const found = await tx.execute<{ on: boolean }>(sql`
        select switched_off_at is null as on from ledger_account_companies
        where organization_id = ${ctx.organizationId} and entity_id = ${input.entityId}
          and account_id = ${input.id}
        for no key update
      `)
      const current = found.rows[0]
      // No row: a company Accounting hasn't set up yet, or a bank account's own account elsewhere.
      if (!current) {
        if (!(await booksRowExists(tx, ctx.organizationId, input.entityId))) {
          throw conflict('ledger_not_set_up', LEDGER_NOT_SET_UP_MESSAGE)
        }
        throw notFound()
      }
      if (current.on === input.on) return accountRowOf(tx, ctx, input.id)
      if (account.bank) throw conflict('bank_account', bankChildKeptMessage(account.bank))
      if (!input.on) {
        if (account.role) throw conflict('role_account', roleAccountMessage(account.role))
        await assertNoBalance(tx, ctx.organizationId, input.id, input.entityId)
      }
      await tx.execute(sql`
        update ledger_account_companies set
          switched_off_at = ${input.on ? null : sql`now()`},
          switched_off_by_user_id = ${input.on ? null : ctx.user.id},
          updated_at = now()
        where organization_id = ${ctx.organizationId} and entity_id = ${input.entityId}
          and account_id = ${input.id}
      `)
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: input.on ? 'finance.account.switched_on' : 'finance.account.switched_off',
        actor: actorOf(ctx),
        target: { type: TARGET, id: input.id, label: label(account) },
        before: { on: !input.on },
        after: { on: input.on },
        // Not `company`: that key names the whole chart switched on for a new company.
        metadata: { entityId: input.entityId, companyName: company.name },
      })
      return accountRowOf(tx, ctx, input.id)
    })
  } catch (error) {
    return mapGuards(error, role)
  }
}
