import type { ORPCError } from '@orpc/server'
import {
  AMOUNT_ZERO_MESSAGE,
  accountOffForCompanyMessage,
  bankParentMessage,
  COUNTERPARTY_INVALID_MESSAGE,
  COUNTERPARTY_NEEDED_MESSAGE,
  COUNTERPARTY_NOT_TAKEN_MESSAGE,
  controlAccountMessage,
  Decimal,
  dimensionNotCarriedMessage,
  dueDateText,
  FX_NEEDED_MESSAGE,
  FX_NOT_NEEDED_MESSAGE,
  type FxRateSource,
  fxAfterStartMessage,
  LEDGER_DIMENSIONS,
  type LedgerDimension,
  LINE_TOO_LARGE_MESSAGE,
  MONEY_LIMIT,
  PROJECT_NEEDED_MESSAGE,
  projectOfCompanyMessage,
  toMoneyString,
  WORKED_OUT_KINDS,
  WORKED_OUT_ROLES,
  type WorkedOutKind,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { badRequest, conflict } from '@/lib/errors'
import { atRate } from '../lines'
import type { Company } from './round'

// A typed or imported opening line, checked the way 0093's line guard checks it, but in words a
// person can act on (plan §4 `setLine`, owner Q5): never a control account (the four worked-out
// accounts, trade payables, Paystack clearing and their children; except the company's own
// Paystack clearing child, which takes Paystack's unsettled balance, slice 13 Q1), only an account that is on
// in the company, in the account's own currency (a foreign bank account's lines carry the rate,
// its source and date), with the project or other company the account needs.

export type AccountFacts = {
  id: string
  code: string
  name: string
  control: boolean
  archived: boolean
  on: boolean
  currency: string
  required: LedgerDimension[]
  collectionAccountId: string | null
  bankEntityId: string | null
  /**
   * A bank parent: the account the bank_ngn or bank_foreign role names (1100, 1150), or any with
   * bank accounts under it. Its bank accounts take the lines, never it.
   */
  bankParent: boolean
  /** The worked-out kind this account takes, if it is one of the four. */
  workedOut: WorkedOutKind | null
  /**
   * The company's own Paystack clearing child (its bank account is a gateway of this company):
   * a control account, but Paystack's unsettled balance at the start is typed on it (owner,
   * Finance slice 13 Q1; 0129's line guard allows the same).
   */
  openingGateway: boolean
}

type FactsRow = {
  id: string
  code: string
  name: string
  control: boolean
  archived: boolean
  on: boolean
  currency: string
  required: string[] | null
  collection_account_id: string | null
  bank_entity_id: string | null
  bank_parent: boolean
  roles: string[] | null
  opening_gateway: boolean
}

const ROLE_KIND = new Map<string, WorkedOutKind>(
  WORKED_OUT_KINDS.map((k) => [WORKED_OUT_ROLES[k], k]),
)

/** The accounts matching `where` (on `a`), as seen from the company. */
export async function accountFacts(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  where: SQL,
): Promise<AccountFacts[]> {
  const result = await tx.execute<FactsRow>(sql`
    select a.id, a.code, a.name, (a.is_control or coalesce(p.is_control, false)) as control,
      a.archived_at is not null as archived,
      (c.account_id is not null and c.switched_off_at is null) as on,
      coalesce(a.currency, 'NGN') as currency, a.required_dimensions::text[] as required,
      a.collection_account_id, a.entity_id as bank_entity_id,
      (exists (select 1 from ledger_accounts b where b.organization_id = a.organization_id
          and b.parent_id = a.id and b.collection_account_id is not null)
        or exists (select 1 from ledger_posting_roles r where r.organization_id = a.organization_id
          and r.account_id = a.id and r.role::text in ('bank_ngn', 'bank_foreign'))) as bank_parent,
      (select array_agg(r.role::text) from ledger_posting_roles r
        where r.organization_id = a.organization_id and r.account_id = a.id) as roles,
      exists (select 1 from collection_accounts g where g.organization_id = a.organization_id
        and g.id = a.collection_account_id and g.kind = 'gateway'
        and g.entity_id = ${entityId}) as opening_gateway
    from ledger_accounts a
    left join ledger_accounts p on p.organization_id = a.organization_id and p.id = a.parent_id
    left join ledger_account_companies c on c.organization_id = a.organization_id
      and c.entity_id = ${entityId} and c.account_id = a.id
    where a.organization_id = ${organizationId} and ${where}
  `)
  return result.rows.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    control: r.control,
    archived: r.archived,
    on: r.on,
    currency: r.currency,
    required: (r.required ?? []).filter((d): d is LedgerDimension =>
      (LEDGER_DIMENSIONS as readonly string[]).includes(d),
    ),
    collectionAccountId: r.collection_account_id,
    bankEntityId: r.bank_entity_id,
    bankParent: r.bank_parent,
    workedOut: (r.roles ?? []).map((role) => ROLE_KIND.get(role)).find((k) => k) ?? null,
    openingGateway: r.opening_gateway,
  }))
}

export type TypedInput = {
  side: 'debit' | 'credit'
  /** In the account's currency. */
  amount: string
  fx: { rate: string; source: FxRateSource; date: string } | null
  projectId: string | null
  counterpartyEntityId: string | null
  memo: string | null
}

/** Where a refusal belongs on a trial balance row. */
export type Field = 'code' | 'project' | 'rate' | 'counterparty' | 'amount'

export type Refusal = { field: Field; error: ORPCError<string, unknown> }

export type CheckedLine = {
  accountId: string
  debit: string
  credit: string
  currency: string
  currencyAmount: string
  fxRate: string | null
  fxRateSource: FxRateSource | null
  fxRateDate: string | null
  projectId: string | null
  counterpartyEntityId: string | null
  memo: string | null
}

/**
 * The account's refusal for this company, if any: a control account (unless the caller allows
 * them: a manual journal by someone with Accounting approve; or it is the company's own Paystack
 * clearing child, typed at the start), or one archived, switched off, or another company's bank
 * account.
 */
export function accountRefusal(
  a: AccountFacts,
  company: Company,
  controlAllowed = false,
): Refusal | null {
  if (a.control && !controlAllowed && !a.openingGateway) {
    return {
      field: 'code',
      error: conflict('control_account', controlAccountMessage(a.code, a.name)),
    }
  }
  if (a.archived || !a.on || (a.bankEntityId !== null && a.bankEntityId !== company.id)) {
    const words = accountOffForCompanyMessage(`${a.code} ${a.name}`, company.name)
    return { field: 'code', error: conflict('account_off', words) }
  }
  // Money in a bank sits on the bank account's own ledger account (1100-01 …), so balances,
  // revaluation (foreign) and bank reconciliation see it; a line on the parent would be cash in
  // no bank at all. 0101's line guard refuses it in the ledger too.
  if (a.bankParent) {
    const error = conflict('bank_parent', bankParentMessage(`${a.code} ${a.name}`))
    return { field: 'code', error }
  }
  return null
}

/** The last day a foreign line's rate may be dated, and the refusal after it. */
export type RateBound = { on: string; refusal: () => ORPCError<string, unknown> }

/**
 * What a line is checked against: the company, its projects, the group, and the day its rate
 * must be on or before (the books' start for opening balances; the journal's date for manual
 * journals, Finance slice 5).
 */
export type LineScope = {
  company: Company
  projects: ReadonlySet<string>
  /** The organization's live companies, id → name. */
  companies: ReadonlyMap<string, string>
  rateOnOrBefore: RateBound | null
  /** Manual journals: control lines pass (the caller has checked Accounting approve). */
  controlAllowed?: boolean
  /** Who can't carry a sale, buyer or phase, for the words ("opening balances" by default). */
  carrier?: string
}

/** A foreign line's rate dated after the start (refused on set, import and send). */
export const rateAfterStart = (fxDate: string | null, startOn: string | null): boolean =>
  fxDate !== null && startOn !== null && fxDate > startOn

export const fxAfterStart = (startOn: string) =>
  badRequest('fx_after_start', fxAfterStartMessage(dueDateText(startOn)))

/** Opening balances' bound: a rate dated after the start can't value a balance at it. */
export const startBound = (startOn: string | null): RateBound | null =>
  startOn ? { on: startOn, refusal: () => fxAfterStart(startOn) } : null

/** The line as stored, or the first thing wrong with it. */
export function checkLine(
  a: AccountFacts,
  scope: LineScope,
  input: TypedInput,
): CheckedLine | Refusal {
  const { company, projects, companies, rateOnOrBefore: bound } = scope
  const refused = accountRefusal(a, company, scope.controlAllowed)
  if (refused) return refused
  const foreign = a.currency !== 'NGN'
  if (foreign && !input.fx)
    return { field: 'rate', error: badRequest('fx_needed', FX_NEEDED_MESSAGE) }
  if (!foreign && input.fx) {
    return { field: 'rate', error: badRequest('fx_needed', FX_NOT_NEEDED_MESSAGE) }
  }
  if (bound && rateAfterStart(input.fx?.date ?? null, bound.on)) {
    return { field: 'rate', error: bound.refusal() }
  }
  if (a.required.includes('project') && !input.projectId) {
    return { field: 'project', error: badRequest('project_needed', PROJECT_NEEDED_MESSAGE) }
  }
  if (input.projectId && !projects.has(input.projectId)) {
    const words = projectOfCompanyMessage(company.name)
    return { field: 'project', error: badRequest('project_other_company', words) }
  }
  if (a.required.includes('counterparty_entity') && !input.counterpartyEntityId) {
    const error = badRequest('counterparty_needed', COUNTERPARTY_NEEDED_MESSAGE)
    return { field: 'counterparty', error }
  }
  const other = input.counterpartyEntityId
  if (other && (other === company.id || !companies.has(other))) {
    const error = badRequest('counterparty_invalid', COUNTERPARTY_INVALID_MESSAGE)
    return { field: 'counterparty', error }
  }
  // A company of the group, then on an account that takes one. Refused rather than dropped: what the maker typed (and approvers see) is what posts, and an
  // other company on any other account would sit in no Between companies pair.
  if (other && !a.required.includes('counterparty_entity')) {
    const error = badRequest('counterparty_not_taken', COUNTERPARTY_NOT_TAKEN_MESSAGE)
    return { field: 'counterparty', error }
  }
  // A typed line can't name a sale, buyer or phase: only control accounts need those.
  const unsupported = a.required.find(
    (d) => !['project', 'counterparty_entity', 'bank_account'].includes(d),
  )
  if (unsupported) {
    const words = dimensionNotCarriedMessage(`${a.code} ${a.name}`, unsupported, scope.carrier)
    const error = conflict('account_dimension', words)
    return { field: 'code', error }
  }
  // The naira (and the amount itself) must fit numeric(14,2): refused in words, never a
  // RangeError or a database error.
  const naira = new Decimal(input.amount).times(input.fx?.rate ?? 1).toDecimalPlaces(2)
  if (naira.abs().gt(MONEY_LIMIT) || new Decimal(input.amount).abs().gt(MONEY_LIMIT)) {
    return { field: 'amount', error: badRequest('amount_too_large', LINE_TOO_LARGE_MESSAGE) }
  }
  const ngn = input.fx ? atRate(input.amount, input.fx.rate) : toMoneyString(input.amount)
  if (!new Decimal(ngn).gt(0)) {
    return { field: 'rate', error: badRequest('amount_zero', AMOUNT_ZERO_MESSAGE) }
  }
  const amount = toMoneyString(input.amount)
  const debit = input.side === 'debit'
  return {
    accountId: a.id,
    debit: debit ? ngn : '0',
    credit: debit ? '0' : ngn,
    currency: a.currency,
    currencyAmount: debit ? amount : new Decimal(amount).negated().toFixed(2),
    fxRate: input.fx?.rate ?? null,
    fxRateSource: input.fx?.source ?? null,
    fxRateDate: input.fx?.date ?? null,
    projectId: input.projectId,
    counterpartyEntityId: input.counterpartyEntityId,
    memo: input.memo,
  }
}

export const isRefusal = (v: CheckedLine | Refusal): v is Refusal => 'error' in v

/** The company's projects (archived ones too: a balance can sit on a finished project). */
export async function companyProjects(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
): Promise<Map<string, string>> {
  const result = await tx.execute<{ id: string; name: string }>(sql`
    select id, name from projects where organization_id = ${organizationId} and entity_id = ${entityId}
  `)
  return new Map(result.rows.map((r) => [r.id, r.name]))
}

/** The organization's live companies (id → name), for the other company of a line. */
export async function groupCompanies(
  tx: DbOrTx,
  organizationId: string,
): Promise<Map<string, string>> {
  const result = await tx.execute<{ id: string; name: string }>(sql`
    select id, name from entities where organization_id = ${organizationId} and archived_at is null
  `)
  return new Map(result.rows.map((r) => [r.id, r.name]))
}
