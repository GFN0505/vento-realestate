import {
  Decimal,
  type importOpeningLinesInput,
  type importOpeningLinesResult,
  MONEY_LIMIT,
  otherCompanyUnknownMessage,
  parseTrialBalanceRow,
  TOTALS_TOO_LARGE_MESSAGE,
  type TrialBalanceProblem,
  toMoneyString,
  type WorkedOutKind,
  workedOutSkippedMessage,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf } from '@/access/context'
import { eachChunk } from '@/db/bulk'
import type { DbOrTx } from '@/db/client'
import { openingBalanceLines } from '@/db/schema'
import { badRequest } from '@/lib/errors'
import { ensureLedgerReady } from '../chart-setup'
import { citeOf, holdCitedRates } from '../fx/hold'
import { auditDraft, bumpVersion, lockDraft } from './draft'
import { booksFacts, companyInScope, type OpeningsCtx, readRound, typedRows } from './round'
import {
  type AccountFacts,
  accountFacts,
  type CheckedLine,
  checkLine,
  companyProjects,
  groupCompanies,
  isRefusal,
  startBound,
} from './typed'

// Import trial balance (Finance slice 3 plan §4 `importLines`, decision 0033): every cell parsed
// again here with the shared parser (never the browser's reading), every code and project looked
// up in the company, and the round's typed lines replaced in one go, or nothing changed and every
// problem listed by row and field. An intercompany row names its other company by name, matched
// in the organization the way projects are. Rows on the four worked-out accounts are left out and returned
// with the old books' figure, so the page can show it beside Vento Real Estate's. The draft is
// the staging: nothing reads it until approval, and Undo is importing again or removing lines.

type Input = z.output<typeof importOpeningLinesInput>
type Result = z.input<typeof importOpeningLinesResult>

type Planned = { row: number; line: CheckedLine }

/** The company's accounts by code, for the codes the file names. */
async function accountsByCode(
  ctx: OpeningsCtx,
  tx: DbOrTx,
  entityId: string,
  codes: readonly string[],
): Promise<Map<string, AccountFacts>> {
  if (codes.length === 0) return new Map()
  const list = sql.join(
    codes.map((c) => sql`${c}`),
    sql`, `,
  )
  const rows = await accountFacts(tx, ctx.organizationId, entityId, sql`a.code in (${list})`)
  return new Map(rows.map((a) => [a.code, a]))
}

/** "Victoria Gardens Phase 2" in any case, with its spaces tidied (projects and companies). */
const nameKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * Replaces the round's typed lines with the file's, or changes nothing and lists the problems.
 * CONFLICT `stale`, `opening_sent`.
 */
export async function importOpeningLines(ctx: OpeningsCtx, input: Input): Promise<Result> {
  await ctx.db.transaction((tx) =>
    ensureLedgerReady(tx, { organizationId: ctx.organizationId, ...actorOf(ctx) }),
  )
  return ctx.db.transaction(async (tx) => {
    const company = await companyInScope(tx, ctx, input.entityId)
    const round = await lockDraft(tx, ctx, company, input.version)
    const problems: TrialBalanceProblem[] = []
    const parsed = input.rows.flatMap((r) => {
      const result = parseTrialBalanceRow(r)
      if (!result.ok) {
        problems.push(...result.problems)
        return []
      }
      return [result.value]
    })
    const accounts = await accountsByCode(ctx, tx, company.id, [
      ...new Set(parsed.map((p) => p.code)),
    ])
    const projectsById = await companyProjects(tx, ctx.organizationId, company.id)
    const projectByName = new Map([...projectsById].map(([id, name]) => [nameKey(name), id]))
    const companies = await groupCompanies(tx, ctx.organizationId)
    const companyByName = new Map([...companies].map(([id, name]) => [nameKey(name), id]))
    const books = await booksFacts(tx, ctx.organizationId, company.id)
    const scope = {
      company,
      projects: new Set(projectsById.keys()),
      companies,
      rateOnOrBefore: startBound(round.startOn ?? books?.ledgerStartOn ?? null),
    }
    const skipped = new Map<string, { kind: WorkedOutKind; net: Decimal }>()
    const planned: Planned[] = []
    for (const p of parsed) {
      const problem = (field: string, message: string) =>
        problems.push({ row: p.row, field, message })
      const account = accounts.get(p.code)
      if (!account) {
        problem('code', `${p.code} isn't in the chart of accounts.`)
        continue
      }
      if (account.workedOut) {
        const signed = p.side === 'credit' ? new Decimal(p.ngn) : new Decimal(p.ngn).negated()
        const seen = skipped.get(p.code) ?? { kind: account.workedOut, net: new Decimal(0) }
        skipped.set(p.code, { ...seen, net: seen.net.plus(signed) })
        continue
      }
      const projectId = p.project ? (projectByName.get(nameKey(p.project)) ?? null) : null
      if (p.project && !projectId) {
        problem('project', `No project called “${p.project}” in ${company.name}.`)
        continue
      }
      const other = p.otherCompany ? (companyByName.get(nameKey(p.otherCompany)) ?? null) : null
      if (p.otherCompany && !other) {
        problem('otherCompany', otherCompanyUnknownMessage(p.otherCompany))
        continue
      }
      const checked = checkLine(account, scope, {
        side: p.side,
        amount: p.foreign ? p.foreign.amount : p.ngn,
        fx: p.foreign
          ? { rate: p.foreign.rate, source: p.foreign.source, date: p.foreign.date }
          : null,
        projectId,
        counterpartyEntityId: other,
        memo: p.memo,
      })
      if (isRefusal(checked)) {
        // A row has no picker beside it: name the account that needs the project.
        const words =
          (checked.error.data as { reason?: string } | undefined)?.reason === 'project_needed'
            ? `${p.code} needs a project`
            : checked.error.message
        problem(checked.field === 'counterparty' ? 'otherCompany' : checked.field, words)
        continue
      }
      planned.push({ row: p.row, line: checked })
    }
    if (problems.length > 0) {
      return { ok: false, problems: problems.sort((a, b) => a.row - b.row) }
    }
    const left = () =>
      [...skipped.entries()].map(([code, sk]) => ({
        code,
        ngn: toMoneyString(sk.net.abs()),
        why: workedOutSkippedMessage(sk.kind),
      }))
    // Checking only: the answer an import would give, with the round as it is.
    if (input.check) {
      return {
        ok: true,
        round: await readRound(tx, ctx, round),
        added: planned.length,
        skipped: left(),
      }
    }
    const sums = planned.reduce(
      (t, p) => ({ debits: t.debits.plus(p.line.debit), credits: t.credits.plus(p.line.credit) }),
      { debits: new Decimal(0), credits: new Decimal(0) },
    )
    if (sums.debits.gt(MONEY_LIMIT) || sums.credits.gt(MONEY_LIMIT)) {
      throw badRequest('amount_too_large', TOTALS_TOO_LARGE_MESSAGE, { field: 'amount' })
    }
    const replaced = (await typedRows(tx, ctx.organizationId, round.id)).length
    await tx
      .delete(openingBalanceLines)
      .where(
        and(
          eq(openingBalanceLines.organizationId, ctx.organizationId),
          eq(openingBalanceLines.openingId, round.id),
        ),
      )
    const values = planned.map((p, i) => ({
      organizationId: ctx.organizationId,
      entityId: company.id,
      openingId: round.id,
      position: i + 1,
      fileRow: p.row,
      ...p.line,
    }))
    // The listed rates the lines copy stay put until this commits (decision 0077).
    await holdCitedRates(
      tx,
      ctx.organizationId,
      planned.map((p) => citeOf(p.line)),
    )
    await eachChunk(values, (chunk) => tx.insert(openingBalanceLines).values(chunk))
    const totals = planned.reduce(
      (t, p) => ({ debits: t.debits.plus(p.line.debit), credits: t.credits.plus(p.line.credit) }),
      { debits: new Decimal(0), credits: new Decimal(0) },
    )
    await auditDraft(tx, ctx, company, round, 'finance.opening_balances.imported', {
      metadata: {
        added: planned.length,
        replaced,
        skipped: [...skipped.values()].length,
        debits: toMoneyString(totals.debits),
        credits: toMoneyString(totals.credits),
      },
    })
    const after = await bumpVersion(tx, round)
    return {
      ok: true,
      round: await readRound(tx, ctx, after),
      added: planned.length,
      skipped: left(),
    }
  })
}
