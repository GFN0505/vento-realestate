import {
  addDays,
  dueDateText,
  journalRef,
  OPENINGS_CHANGED_MESSAGE,
  OPENINGS_LOCKED_MESSAGE,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import { StaleError } from '@/approvals/errors'
import { approvalMetadata, type ExecuteMeta, type ExecuteResult } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { openingBalances } from '@/db/schema'
import { recordAudit } from '@/modules/audit/audit.service'
import { companyLockKey } from '../books'
import { countCandidates } from '../catch-up/candidates'
import { startCatchUp } from '../catch-up/run'
import type { DraftLine } from '../lines'
import { resolveAccounts } from '../roles'
import { type ToWrite, writeEntries } from '../write'
import type { OpeningsPayload } from './approvals'
import { writeCoveredLinks } from './cover'
import { booksFacts, type RoundRow, totalsOf, typedDraftLine, typedRows } from './round'
import { fingerprint, workedOutLines } from './worked-out'

// The last approval of `finance.opening_balances.post` (Finance slice 3 plan §5 "Execute",
// decisions 0057 and 0068), in the approving transaction, as the maker:
//   1. The company's posting lock, exclusive (it waits for live postings in flight and holds new
//      ones before they lock anything: the opening entry's lines take KEY SHARE on every sale and
//      project they name), then the books row and the round, FOR UPDATE.
//   2. Re-checked: the round is sent at the version asked about; round 1 before the start,
//      adjustments after; no month locked; round 1's worked-out lines, worked out again with the
//      frozen deliveries, match the fingerprint; every account is still on and not archived.
//      Anything else: StaleError, and the engine expires the request with the words.
//   3. Round 1: `started_at` (the entry guard needs it first).
//   4. One entry, `opening_balance · posted`, dated the start: typed lines first, then the
//      worked-out ones.
//   5. Round 1: the covered links, and the catch-up's total.
//   6. The round posted; audited with the approvers.
// Round 1's catch-up starts after commit, on the pool.
// `released` hands the round back as a draft when the request ends without posting.

const stale = (note: string) => new StaleError(note, { note })

async function lockRound(tx: DbOrTx, organizationId: string, id: string): Promise<RoundRow | null> {
  const [row] = await tx
    .select()
    .from(openingBalances)
    .where(and(eq(openingBalances.organizationId, organizationId), eq(openingBalances.id, id)))
    .for('update')
  return row ?? null
}

async function roundCompany(tx: DbOrTx, organizationId: string, openingId: string) {
  const result = await tx.execute<{ entity_id: string; company_name: string }>(sql`
    select o.entity_id, e.name as company_name from opening_balances o
    join entities e on e.organization_id = o.organization_id and e.id = o.entity_id
    where o.organization_id = ${organizationId} and o.id = ${openingId}
  `)
  return result.rows[0] ?? null
}

/** The company lock, exclusive: the lock order's first company-level lock (plan §6). */
export async function lockCompanyExclusive(tx: DbOrTx, organizationId: string, entityId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(${companyLockKey(organizationId, entityId)})`)
}

/** Any account the entry would post to that is archived or off in the company now. */
async function unusableAccount(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  accountIds: readonly string[],
) {
  const unique = [...new Set(accountIds)]
  if (unique.length === 0) return null
  const result = await tx.execute<{ code: string; name: string }>(sql`
    select a.code, a.name from ledger_accounts a
    left join ledger_account_companies c on c.organization_id = a.organization_id
      and c.entity_id = ${entityId} and c.account_id = a.id
    where a.organization_id = ${organizationId}
      and a.id in (${sql.join(
        unique.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
      and (a.archived_at is not null or c.account_id is null or c.switched_off_at is not null)
    order by a.code
    limit 1
  `)
  return result.rows[0] ?? null
}

/** "Opening balances at 30 Nov 2026" or "Opening balances adjustment 2 at 30 Nov 2026". */
const descriptionOf = (round: number, startOn: string) =>
  round === 1
    ? `Opening balances at ${dueDateText(startOn)}`
    : `Opening balances adjustment ${round} at ${dueDateText(startOn)}`

/** Posts, covers and starts. See the steps above. */
export async function executeOpenings(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: OpeningsPayload,
  meta: ExecuteMeta,
): Promise<ExecuteResult> {
  const org = ctx.organizationId
  const head = await roundCompany(tx, org, p.openingId)
  // The maker's companies as they are now: one taken out of their limit since can't post, and
  // nor can a maker since limited to projects (accounting is company-level; the engine re-checks
  // only the module permission).
  const limit = ctx.member.entityIds
  const outOfScope = limit !== null && head !== null && !limit.includes(head.entity_id)
  if (!head || outOfScope || ctx.member.projectIds !== null) {
    throw stale(OPENINGS_CHANGED_MESSAGE)
  }
  const company = { id: head.entity_id, name: head.company_name }
  await lockCompanyExclusive(tx, org, company.id)
  const books = await booksFacts(tx, org, company.id, true)
  const round = await lockRound(tx, org, p.openingId)
  if (!books || !round || round.status !== 'sent' || round.version !== p.version) {
    throw stale(OPENINGS_CHANGED_MESSAGE)
  }
  const first = round.round === 1
  if (first === (books.startedAt !== null) || !round.startOn || round.totalDebits === null) {
    throw stale(OPENINGS_CHANGED_MESSAGE)
  }
  if (books.lockedThrough) throw stale(OPENINGS_LOCKED_MESSAGE)
  const startOn = round.startOn
  const scope = { organizationId: org, entityId: company.id, startOn }
  const worked = first
    ? await workedOutLines(tx, { ...scope, countedGrnIds: round.countedGrnIds })
    : { lines: [] }
  if (first && fingerprint(worked.lines) !== round.fingerprint) {
    throw stale(OPENINGS_CHANGED_MESSAGE)
  }
  const typed = await typedRows(tx, org, round.id)
  const lines: DraftLine[] = [...typed.map(typedDraftLine), ...worked.lines]
  const totals = totalsOf(lines)
  if (!totals.net.isZero() || !totals.debits.eq(round.totalDebits)) {
    throw stale(OPENINGS_CHANGED_MESSAGE)
  }
  const actor = { organizationId: org, ...actorOf(ctx) }
  const accounts = await resolveAccounts(tx, actor, lines)
  const off = await unusableAccount(tx, org, company.id, accounts)
  if (off) {
    throw stale(
      `${off.code} ${off.name} was archived or switched off for ${company.name} after these were sent. Check them and send again.`,
    )
  }
  const books1 = sql`organization_id = ${org} and entity_id = ${company.id}`
  if (first) {
    await tx.execute(sql`update books_settings set started_at = now(), updated_at = now()
      where ${books1}`)
  }
  const item: ToWrite = {
    key: { source: 'opening_balance', id: round.id, event: 'posted' },
    built: {
      kind: 'entry',
      event: 'posted',
      entryDate: startOn,
      description: descriptionOf(round.round, startOn),
      reversesEntryId: null,
      reason: null,
      approvalRequestId: meta.approvalRequestId,
      lines,
    },
    accounts,
  }
  const [entry] = await writeEntries(tx, actor, company.id, [item])
  if (!entry) throw new Error('ledger: the opening entry was not written')
  let toPost = 0
  let covered: Record<string, number> = {}
  if (first) {
    covered = await writeCoveredLinks(tx, { ...scope, countedGrnIds: round.countedGrnIds })
    toPost = await countCandidates(tx, { ...scope, lockedThrough: null })
    await tx.execute(sql`update books_settings
      set catch_up_started_at = now(), catch_up_total = ${toPost}::int, updated_at = now()
      where ${books1}`)
  }
  await tx
    .update(openingBalances)
    .set({
      status: 'posted',
      entryId: entry.entryId,
      postedAt: sql`now()`,
      version: sql`${openingBalances.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(and(eq(openingBalances.organizationId, org), eq(openingBalances.id, round.id)))
  const number = journalRef(entry.number)
  const target = { type: 'opening_balance', id: round.id, label: company.name }
  await recordAudit(tx, {
    organizationId: org,
    action: 'finance.opening_balances.posted',
    actor: actorOf(ctx),
    target,
    metadata: {
      entityId: company.id,
      round: round.round,
      startOn,
      entryId: entry.entryId,
      number,
      typedLines: typed.length,
      workedOutLines: worked.lines.length,
      totalDebits: round.totalDebits,
      ...approvalMetadata(meta),
    },
  })
  const firstDay = dueDateText(addDays(startOn, 1))
  if (!first) {
    const notice = `Opening balances adjusted for ${company.name}`
    // The engine's own "… approved" gives way to this (approvals/after-commit.ts).
    return { notice, emails: [], afterCommit: async () => ({ notice }) }
  }
  await recordAudit(tx, {
    organizationId: org,
    action: 'finance.books.started',
    actor: actorOf(ctx),
    target: { type: 'entity', id: company.id, label: company.name },
    metadata: {
      startOn,
      entryId: entry.entryId,
      number,
      toPost,
      covered,
      ...approvalMetadata(meta),
    },
  })
  const records = toPost === 1 ? '1 record' : `${toPost.toLocaleString('en-NG')} records`
  const notice =
    toPost > 0
      ? `Books started for ${company.name} · posting ${records} since ${firstDay}`
      : `Books started for ${company.name}`
  return {
    notice,
    emails: [],
    // On the pool (the engine's after-commit db), never this transaction; not awaited: the
    // catch-up runs on behind the response, and `finance catch-up` finishes what it can't. The
    // notice replaces the engine's "… approved" for the approver's toast.
    afterCommit: async (deps) => {
      void startCatchUp(deps.db, org, company.id)
      return { notice }
    },
  }
}

/**
 * The request ended without posting (rejected, expired, cancelled, or its maker left): the round
 * is a draft again with its lines kept, the request it came back from noted, and (round 1) the
 * freeze lifted. Same lock order as send and execute.
 */
export async function releaseOpenings(
  tx: DbOrTx,
  organizationId: string,
  p: OpeningsPayload,
  ended: { requestId: string },
): Promise<void> {
  const head = await roundCompany(tx, organizationId, p.openingId)
  if (!head) return
  await lockCompanyExclusive(tx, organizationId, head.entity_id)
  const books = await booksFacts(tx, organizationId, head.entity_id, true)
  const round = await lockRound(tx, organizationId, p.openingId)
  if (round?.status !== 'sent') return
  if (round.approvalRequestId && round.approvalRequestId !== ended.requestId) return
  await tx
    .update(openingBalances)
    .set({
      status: 'draft',
      sentAt: null,
      sentByUserId: null,
      approvalRequestId: null,
      startOn: null,
      fingerprint: null,
      totalDebits: null,
      countedGrnIds: sql`'{}'::uuid[]`,
      lastApprovalRequestId: ended.requestId,
      version: sql`${openingBalances.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(
      and(eq(openingBalances.organizationId, organizationId), eq(openingBalances.id, round.id)),
    )
  if (round.round === 1 && books && !books.startedAt) {
    await tx.execute(sql`update books_settings set opening_sent_at = null, updated_at = now()
      where organization_id = ${organizationId} and entity_id = ${head.entity_id}`)
  }
}
