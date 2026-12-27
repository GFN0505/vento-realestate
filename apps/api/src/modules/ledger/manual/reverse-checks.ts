import type { ORPCError } from '@orpc/server'
import {
  alreadyReversedMessage,
  beforeOriginalMessage,
  dueDateText,
  isReversalMessage,
  JOURNAL_DATE_IN_FUTURE_MESSAGE,
  journalBooksNotStartedMessage,
  journalRef,
  lagosTodayIso,
  manualControlMessage,
  REVERSAL_WAITING_MESSAGE,
  reverseAccountOffMessage,
  reverseAccountSwitchedOffMessage,
  reverseDimensionMessage,
} from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { pendingRequestId } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { badRequest, conflict } from '@/lib/errors'
import { missingDimension } from '../accounts-usable'
import { booksClosedError, closedFor, readBooks } from '../books'
import { mirror, type StoredLine } from '../lines'
import { entryLines } from '../links'
import { ENTRY_TARGET, JOURNAL_ACTION } from './keys'
import { inScope } from './scope'

// What Reverse journal checks (Finance slice 5 plan §5 "Reverse", owner Q3), both when it is
// asked for and again when the last approval lands:
//   - the entry is a manual journal's posting, not a reversal, and not reversed already;
//   - (at request only) no reversal of it waiting for approval;
//   - the date: not after today (Lagos), not before the journal's own date, in open books;
//   - a control account among its lines only for a maker with Accounting approve (decision
//     0074: only they write to control accounts, and a reversal writes to each of them);
//   - every account it posted to still on in the company and not archived, with every detail
//     the account requires now on the original's lines: the mirror reuses them line for line
//     (0090's mirror guard), so it can't add one, and 0090's line guard would refuse it.
// Each refusal is the error the request answers with; execute turns its words into a StaleError.

export type ReversalEntry = {
  id: string
  entity_id: string
  company_name: string
  company_archived: boolean
  number: number
  entry_date: string
  description: string
  source_type: string
  source_id: string
  event: string
  reverses_entry_id: string | null
  drafted_by_user_id: string | null
  sent_by_user_id: string | null
  editor_user_ids: string[] | null
  total_debits: string
}

async function readEntry(tx: DbOrTx, organizationId: string, entryId: string, scope: SQL) {
  const result = await tx.execute<ReversalEntry>(sql`
    select e.id, e.entity_id, c.name as company_name, c.archived_at is not null as company_archived,
      e.number, e.entry_date::text as entry_date, e.description, e.source_type::text as source_type,
      e.source_id, e.event::text as event, e.reverses_entry_id,
      d.created_by_user_id as drafted_by_user_id, d.sent_by_user_id,
      d.editor_user_ids::text[] as editor_user_ids,
      (select coalesce(sum(l.debit), 0)::text from journal_lines l
        where l.organization_id = e.organization_id and l.entry_id = e.id) as total_debits
    from journal_entries e
    join entities c on c.organization_id = e.organization_id and c.id = e.entity_id
    left join journal_drafts d on d.organization_id = e.organization_id and d.id = e.source_id
      and e.source_type = 'manual_journal'
    where e.organization_id = ${organizationId} and e.id = ${entryId}
      and e.source_type = 'manual_journal' and ${scope}
  `)
  return result.rows[0] ?? null
}

/** A manual journal's entry in the caller's companies; null outside them, or for any other source. */
export function entryForApproval(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  entryId: string,
): Promise<ReversalEntry | null> {
  return readEntry(tx, ctx.organizationId, entryId, inScope(ctx.member, sql`e.entity_id`))
}

/** The same entry with no scope filter (execute checks the maker's scope itself). */
export function entryHead(
  tx: DbOrTx,
  organizationId: string,
  entryId: string,
): Promise<ReversalEntry | null> {
  return readEntry(tx, organizationId, entryId, sql`true`)
}

/** The entry that reverses this one, if any. */
async function reversedBy(tx: DbOrTx, organizationId: string, entryId: string) {
  const result = await tx.execute<{ number: number }>(sql`
    select number from journal_entries
    where organization_id = ${organizationId} and reverses_entry_id = ${entryId}
    limit 1
  `)
  return result.rows[0]?.number ?? null
}

type OffAccount = { code: string; name: string; archived: boolean }

/** The first account (by code) of the entry's that is archived or off in its company now. */
async function offAccount(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  entryId: string,
): Promise<OffAccount | null> {
  const result = await tx.execute<OffAccount>(sql`
    select a.code, a.name, a.archived_at is not null as archived
    from ledger_accounts a
    left join ledger_account_companies c on c.organization_id = a.organization_id
      and c.entity_id = ${entityId} and c.account_id = a.id
    where a.organization_id = ${organizationId}
      and a.id in (select l.account_id from journal_lines l
        where l.organization_id = ${organizationId} and l.entry_id = ${entryId})
      and (a.archived_at is not null or c.account_id is null or c.switched_off_at is not null)
    order by a.code
    limit 1
  `)
  return result.rows[0] ?? null
}

/**
 * The first control account (by code) the entry posted to, the account's own flag or its
 * parent's. Only a maker with Accounting approve writes to one (decision 0074, owner Q2), and a
 * reversal writes to every account the journal did.
 */
async function controlAccount(tx: DbOrTx, organizationId: string, entryId: string) {
  const result = await tx.execute<{ code: string; name: string }>(sql`
    select a.code, a.name from ledger_accounts a
    left join ledger_accounts p on p.organization_id = a.organization_id and p.id = a.parent_id
    where a.organization_id = ${organizationId}
      and a.id in (select l.account_id from journal_lines l
        where l.organization_id = ${organizationId} and l.entry_id = ${entryId})
      and (a.is_control or coalesce(p.is_control, false))
    order by a.code
    limit 1
  `)
  return result.rows[0] ?? null
}

/** Whether a company a line names has been archived since (execute's re-check, as post's). */
export async function archivedCounterparty(
  tx: DbOrTx,
  organizationId: string,
  entryId: string,
): Promise<boolean> {
  const result = await tx.execute(sql`
    select 1 from journal_lines l
    join entities c on c.organization_id = l.organization_id and c.id = l.counterparty_entity_id
    where l.organization_id = ${organizationId} and l.entry_id = ${entryId}
      and c.archived_at is not null
    limit 1
  `)
  return result.rows.length > 0
}

/** The entry's lines once reversed, in its order (what execute posts). */
export async function mirroredLines(tx: DbOrTx, organizationId: string, entryId: string) {
  const stored: StoredLine[] = await entryLines(tx, organizationId, entryId)
  return { stored, lines: mirror(stored) }
}

/**
 * Why this entry can't be reversed on `on` now, or null. `waiting`: whether to refuse a reversal
 * already waiting (the request asks; execute is that request). Call after holdBooks.
 */
export async function reversalRefusal(
  tx: DbOrTx,
  organizationId: string,
  e: ReversalEntry,
  on: string,
  options: { waiting: boolean; canApprove: boolean },
): Promise<ORPCError<'CONFLICT' | 'BAD_REQUEST', unknown> | null> {
  const number = journalRef(e.number)
  if (e.event !== 'posted' || e.reverses_entry_id) {
    return conflict('is_reversal', isReversalMessage(number))
  }
  const by = await reversedBy(tx, organizationId, e.id)
  if (by !== null)
    return conflict('already_reversed', alreadyReversedMessage(number, journalRef(by)))
  if (options.waiting) {
    const subject = { type: ENTRY_TARGET, id: e.id }
    if (await pendingRequestId(tx, organizationId, JOURNAL_ACTION, subject)) {
      return conflict('reversal_waiting', REVERSAL_WAITING_MESSAGE)
    }
  }
  if (on > lagosTodayIso()) {
    return badRequest('date_in_future', JOURNAL_DATE_IN_FUTURE_MESSAGE, { field: 'date' })
  }
  if (on < e.entry_date) {
    return badRequest('before_original', beforeOriginalMessage(dueDateText(e.entry_date)), {
      field: 'date',
    })
  }
  const books = await readBooks(tx, organizationId, e.entity_id)
  if (!books?.startedAt) {
    return conflict('books_not_started', journalBooksNotStartedMessage(e.company_name))
  }
  const closed = closedFor(books, on)
  if (closed) return booksClosedError(books, closed, on)
  const off = await offAccount(tx, organizationId, e.entity_id, e.id)
  if (off) {
    const account = `${off.code} ${off.name}`
    return conflict(
      'account_off',
      off.archived
        ? reverseAccountOffMessage(account)
        : reverseAccountSwitchedOffMessage(account, e.company_name),
    )
  }
  if (!options.canApprove) {
    const control = await controlAccount(tx, organizationId, e.id)
    if (control) {
      return conflict('control_account', manualControlMessage(control.code, control.name))
    }
  }
  const { stored, lines } = await mirroredLines(tx, organizationId, e.id)
  const accounts = stored.map((l) => l.accountId)
  const missing = await missingDimension(tx, organizationId, lines, accounts)
  if (missing) {
    const words = reverseDimensionMessage(`${missing.code} ${missing.name}`, missing.dimension)
    return conflict('account_dimension', words)
  }
  return null
}
