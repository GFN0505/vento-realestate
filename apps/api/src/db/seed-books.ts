import {
  lagosTodayIso,
  type OpeningLineInput,
  setOpeningLineInput,
  toMoneyString,
} from '@vento/shared'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { decide } from '@/approvals/engine'
import { approvalPlugins } from '@/approvals/registry'
import { getBooks, suggestedStart, updateBooks } from '@/modules/ledger/books-settings'
import { runCatchUp } from '@/modules/ledger/catch-up/run'
import {
  balanceWithEquity,
  getOpenings,
  removeOpeningLine,
  setOpeningLine,
} from '@/modules/ledger/openings/draft'
import { sendOpenings } from '@/modules/ledger/openings/send'
import type { Storage } from '@/storage'
import type { DbOrTx } from './client'
import { collectionAccounts, entities, ledgerAccounts, projects } from './schema'
import { BOOKS_SEEDS, type BooksLineSeed, type BooksSeed } from './seed-books-data'
import { type Person, seedContextOf } from './seed-subscriptions'

// The golden thread's books started through the real path (Finance slice 3 plan §10 row 3): for
// each live company, Aisha takes the suggested start (the month-end before its first receipt; an
// intercompany pair on one day), types the opening balances (seed-books-data.ts: they balance, so
// nothing goes on opening balance equity) and sends them; Olumide approves in the inbox's own
// engine; then the catch-up posts everything after the start, run here to the end instead of in
// the background. After the ledger seed (the chart). Idempotent and resumable: a started company
// is skipped; a round already sent is approved, not sent again; a draft left with other lines is
// retyped; companies are counted started from their books after the decision.

export type BooksSeedInput = {
  organizationId: string
  aisha: Person
  owner: Person
  storage: Storage
  /** Lagos today, for the suggested start; tests pin it with the rest of the thread's dates. */
  today?: string
}

export type BooksSeedResult = {
  /** Companies whose books are started. */
  started: number
  /** Records the catch-up posted on this run. */
  posted: number
  /** Companies whose catch-up stopped on a record (zero on the golden thread). */
  stopped: number
}

type Company = { id: string; name: string }

async function companiesByName(db: DbOrTx, organizationId: string): Promise<Map<string, Company>> {
  const rows = await db
    .select({ id: entities.id, name: entities.name })
    .from(entities)
    .where(
      and(
        eq(entities.organizationId, organizationId),
        inArray(
          entities.name,
          BOOKS_SEEDS.map((b) => b.company),
        ),
        isNull(entities.archivedAt),
      ),
    )
  return new Map(rows.map((r) => [r.name, r]))
}

async function accountFor(
  db: DbOrTx,
  organizationId: string,
  line: BooksLineSeed,
): Promise<string> {
  const bank = line.account.startsWith('bank:') ? line.account.slice(5) : null
  const rows = bank
    ? await db
        .select({ id: ledgerAccounts.id })
        .from(ledgerAccounts)
        .innerJoin(
          collectionAccounts,
          and(
            eq(collectionAccounts.organizationId, ledgerAccounts.organizationId),
            eq(collectionAccounts.id, ledgerAccounts.collectionAccountId),
          ),
        )
        .where(
          and(
            eq(ledgerAccounts.organizationId, organizationId),
            eq(collectionAccounts.accountNumber, bank),
          ),
        )
    : await db
        .select({ id: ledgerAccounts.id })
        .from(ledgerAccounts)
        .where(
          and(
            eq(ledgerAccounts.organizationId, organizationId),
            eq(ledgerAccounts.code, line.account),
          ),
        )
  const [row] = rows
  if (!row) throw new Error(`Seed account missing: ${line.account}`)
  return row.id
}

/** The seed's lines as the service takes them, ids resolved. */
async function seedLines(
  ctx: ServiceContext,
  seed: BooksSeed,
  company: Company,
  companies: Map<string, Company>,
): Promise<OpeningLineInput[]> {
  const lines: OpeningLineInput[] = []
  for (const line of seed.lines) {
    const counterparty = line.counterparty ? companies.get(line.counterparty) : undefined
    if (line.counterparty && !counterparty)
      throw new Error(`Seed company missing: ${line.counterparty}`)
    const projectId = line.project
      ? await projectFor(ctx.db, ctx.organizationId, company, line.project)
      : undefined
    lines.push({
      accountId: await accountFor(ctx.db, ctx.organizationId, line),
      side: line.side,
      amount: line.amount,
      ...(counterparty && { counterpartyEntityId: counterparty.id }),
      ...(projectId && { projectId }),
      ...(line.memo && { memo: line.memo }),
    })
  }
  return lines
}

async function projectFor(db: DbOrTx, organizationId: string, company: Company, name: string) {
  const [row] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(
        eq(projects.organizationId, organizationId),
        eq(projects.entityId, company.id),
        eq(projects.name, name),
      ),
    )
  if (!row) throw new Error(`Seed project missing: ${name} in ${company.name}`)
  return row.id
}

/** A line as compared: account, side, naira, other company and project. */
const lineKey = (l: {
  accountId: string
  side: string
  amount: string
  counterpartyEntityId?: string | null
  projectId?: string | null
}) =>
  [
    l.accountId,
    l.side,
    toMoneyString(l.amount),
    l.counterpartyEntityId ?? '',
    l.projectId ?? '',
  ].join('|')

/**
 * Aisha's draft: the start, then the seed's lines (retyped when an earlier run or a person left
 * other ones), the difference on equity (none: the seed's lines balance), and the send. A round
 * already sent is left as it is, for Olumide to decide.
 */
async function sendRound(
  aisha: ServiceContext,
  seed: BooksSeed,
  company: Company,
  startOn: string,
  companies: Map<string, Company>,
): Promise<string> {
  const books = await getBooks(aisha, company.id)
  if (books.ledgerStartOn !== startOn && books.state === 'not_started') {
    await updateBooks(aisha, {
      entityId: company.id,
      version: books.version,
      ledgerStartOn: startOn,
    })
  }
  let round = await getOpenings(aisha, company.id)
  if (round.status === 'draft') {
    const wanted = await seedLines(aisha, seed, company, companies)
    const have = round.typed.map((l) => lineKey({ ...l, amount: l.ngn })).sort()
    if (have.join('\n') !== wanted.map(lineKey).sort().join('\n')) {
      for (const line of round.typed) {
        round = await removeOpeningLine(aisha, {
          entityId: company.id,
          version: round.version,
          lineId: line.id,
        })
      }
      for (const line of wanted) {
        round = await setOpeningLine(
          aisha,
          setOpeningLineInput.parse({ entityId: company.id, version: round.version, line }),
        )
      }
    }
    round = await balanceWithEquity(aisha, { entityId: company.id, version: round.version })
    round = (
      await sendOpenings(aisha, { entityId: company.id, version: round.version, note: seed.note })
    ).round
  }
  const requestId = round.sent?.requestId
  if (!requestId) throw new Error(`${company.name}'s opening balances weren't sent for approval`)
  return requestId
}

/**
 * Each company's start: the one it has once sent or started, else the suggestion (the month-end
 * before its first receipt). An intercompany pair takes the one fixed already, or the earlier.
 */
async function startsFor(
  owner: ServiceContext,
  companies: Map<string, Company>,
  today: string,
): Promise<Map<string, string>> {
  const own = new Map<string, { startOn: string; fixed: boolean }>()
  for (const seed of BOOKS_SEEDS) {
    const company = companies.get(seed.company)
    if (!company) throw new Error(`Seed company missing: ${seed.company}`)
    const b = await getBooks(owner, company.id)
    const fixed = b.startedAt !== null || b.state === 'sent'
    // The suggestion as at the seed's today, not the clock's: a pinned thread keeps its start.
    const suggested = suggestedStart(b.firstReceiptOn, today)
    own.set(seed.company, { startOn: (fixed && b.ledgerStartOn) || suggested, fixed })
  }
  const starts = new Map([...own].map(([name, o]) => [name, o.startOn]))
  for (const seed of BOOKS_SEEDS) {
    if (!seed.startsWith) continue
    const mine = own.get(seed.company)
    const theirs = own.get(seed.startsWith)
    if (!mine || !theirs) throw new Error(`Seed pair missing: ${seed.startsWith}`)
    const pair = theirs.fixed
      ? theirs.startOn
      : mine.fixed
        ? mine.startOn
        : ([mine.startOn, theirs.startOn].sort()[0] ?? mine.startOn)
    starts.set(seed.company, pair)
    starts.set(seed.startsWith, pair)
  }
  return starts
}

export async function seedBooks(db: DbOrTx, input: BooksSeedInput): Promise<BooksSeedResult> {
  const base = { organizationId: input.organizationId, storage: input.storage }
  const aisha = await seedContextOf(db, { ...base, grace: input.aisha })
  const owner = await seedContextOf(db, { ...base, grace: input.owner })
  const companies = await companiesByName(db, input.organizationId)
  const starts = await startsFor(owner, companies, input.today ?? lagosTodayIso())
  const result: BooksSeedResult = { started: 0, posted: 0, stopped: 0 }
  for (const seed of BOOKS_SEEDS) {
    const company = companies.get(seed.company)
    const startOn = starts.get(seed.company)
    if (!company || !startOn) throw new Error(`Seed company missing: ${seed.company}`)
    if (!(await getBooks(owner, company.id)).startedAt) {
      const requestId = await sendRound(aisha, seed, company, startOn, companies)
      await decide(owner, { requestId, decision: 'approve' }, approvalPlugins())
    }
    // Counted from the books, not from the decision: an approval that expired starts nothing.
    if (!(await getBooks(owner, company.id)).startedAt) continue
    const caught = await runCatchUp(db, input.organizationId, company.id)
    result.started += 1
    result.posted += caught.posted
    if (caught.outcome === 'stopped') result.stopped += 1
  }
  return result
}
