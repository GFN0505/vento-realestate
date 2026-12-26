import { ORPCError } from '@orpc/server'
import {
  dueDateText,
  FX_NOT_NEEDED_MESSAGE,
  fxAfterJournalDateMessage,
  hasPermission,
  type JournalField,
  MANUAL_JOURNALS_CARRIER,
  manualControlMessage,
  type manualLineInput,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { badRequest, conflict, notFound } from '@/lib/errors'
import type { Company } from '../openings/round'
import {
  type AccountFacts,
  accountFacts,
  accountRefusal,
  type CheckedLine,
  checkLine,
  companyProjects,
  type Field,
  groupCompanies,
  isRefusal,
  type LineScope,
} from '../openings/typed'

// A manual journal's lines, checked as the line guard will check them at posting, in words a
// person can act on (Finance slice 5 plan §5 "Line checks", owner Q2 and Q4). Shared with opening
// balances (openings/typed.ts): an account on in the company, not archived; a foreign bank
// account's own ledger account in its currency with the rate (dated on or before the journal's
// date), its source and date, every other line in naira; the project or other company the account
// needs. Control accounts take lines only from someone with Accounting approve, and only where the
// sheet carries what they need (never a sale, buyer or phase). Every refusal names its line and
// field, so the sheet shows the words under it and keeps what was typed.

/** The sheet's field for each place a line check refuses. */
const FIELD: Record<Field, JournalField> = {
  code: 'account',
  project: 'project',
  rate: 'rate',
  counterparty: 'counterparty',
  amount: 'amount',
}

/** The refusal with the line (1-based) and field the words sit under. */
export function atLine(
  error: ORPCError<string, unknown>,
  position: number | null,
  field: JournalField,
): ORPCError<string, unknown> {
  const data = (error.data ?? {}) as Record<string, unknown>
  return new ORPCError(error.code, {
    message: error.message,
    data: { ...data, ...(position !== null && { position }), field },
  })
}

export type ManualLine = z.output<typeof manualLineInput>

export type JournalScope = LineScope & {
  /** The maker has Accounting approve: control lines pass, with a reason at send. */
  canApprove: boolean
}

/** What the journal's lines are checked against, for a company on a date. */
export async function journalScope(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  company: Company,
  entryOn: string,
): Promise<JournalScope> {
  const canApprove = hasPermission(ctx.member.permissions, 'accounting', 'approve')
  return {
    company,
    projects: new Set((await companyProjects(tx, ctx.organizationId, company.id)).keys()),
    companies: await groupCompanies(tx, ctx.organizationId),
    rateOnOrBefore: {
      on: entryOn,
      refusal: () => badRequest('fx_after_date', fxAfterJournalDateMessage(dueDateText(entryOn))),
    },
    controlAllowed: canApprove,
    carrier: MANUAL_JOURNALS_CARRIER,
    canApprove,
  }
}

/** The accounts the lines name, as the company sees them; NOT_FOUND for one not in the chart. */
export async function linesAccounts(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  accountIds: readonly string[],
): Promise<Map<string, AccountFacts>> {
  const unique = [...new Set(accountIds)]
  if (unique.length === 0) return new Map()
  const list = sql.join(
    unique.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  const facts = await accountFacts(tx, organizationId, entityId, sql`a.id in (${list})`)
  const byId = new Map(facts.map((a) => [a.id, a]))
  if (unique.some((id) => !byId.has(id))) throw notFound()
  return byId
}

export type JournalLine = CheckedLine & { position: number; account: AccountFacts }

/** One line as stored, or its refusal (thrown) at `position`. */
export function checkJournalLine(
  account: AccountFacts,
  scope: JournalScope,
  input: ManualLine,
  position: number,
): JournalLine {
  if (account.control && !scope.canApprove) {
    const words = manualControlMessage(account.code, account.name)
    throw atLine(conflict('control_account', words), position, 'account')
  }
  // The account's own refusals first (archived, off, another company's bank account) …
  const off = accountRefusal(account, scope.company, true)
  if (off) throw atLine(off.error, position, FIELD[off.field])
  // … then naira given a rate, which opening balances word as `fx_needed`.
  if (account.currency === 'NGN' && input.fx) {
    throw atLine(badRequest('fx_not_needed', FX_NOT_NEEDED_MESSAGE), position, 'rate')
  }
  const checked = checkLine(account, scope, {
    side: input.side,
    amount: input.amount,
    fx: input.fx ?? null,
    projectId: input.projectId ?? null,
    counterpartyEntityId: input.counterpartyEntityId ?? null,
    memo: input.memo || null,
  })
  if (isRefusal(checked)) throw atLine(checked.error, position, FIELD[checked.field])
  return { ...checked, position, account }
}

/** Every line in order; the first refusal is thrown with its line and field. */
export function checkJournalLines(
  accounts: ReadonlyMap<string, AccountFacts>,
  scope: JournalScope,
  lines: readonly ManualLine[],
): JournalLine[] {
  return lines.map((line, i) => {
    const account = accounts.get(line.accountId)
    if (!account) throw notFound()
    return checkJournalLine(account, scope, line, i + 1)
  })
}
