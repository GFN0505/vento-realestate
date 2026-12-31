import { ORPCError } from '@orpc/server'
import {
  accountArchivedMessage,
  accountNotOnMessage,
  accountSwitchedOffMessage,
  catchUpUnexpectedMessage,
  dueDateText,
  receiptRef,
  subscriptionRef,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { errorSummary } from '@/lib/error-summary'
import { isForeignKeyViolation, isGuardViolation } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { recordAudit } from '@/modules/audit/audit.service'
import { accountsFor } from '../post'
import type { LedgerKey } from '../sources/types'
import { SYSTEM_ACTOR } from '../system-actor'

// A record the catch-up can't post (Finance slice 3 plan §6, owner Q4): the catch-up stops on it,
// visibly, and carries on by itself once it's fixed (the next `finance catch-up` run, within 15
// minutes, or **Try again** at once). Live postings carry on meanwhile. What the page shows is
// stored on the books row: the record ("receipt RCT-0057") and why, in the words a person would
// get recording it today. A database guard's refusal (an account switched off behind the service's
// back) is named by working out the key's accounts again; anything else is "Something went wrong
// posting …" with the error logged by code and constraint only, never personal data.

export { SYSTEM_ACTOR } from '../system-actor'

export type Stop = {
  source: LedgerKey['source']
  sourceId: string
  event: LedgerKey['event']
  label: string
  code: string
  message: string
}

const ref = (n: number | null) => receiptRef(n ?? 0)

/** "receipt RCT-0057", "the reversal of goods received GRN-0012", "the refund due on SUB-0142". */
export async function labelOf(tx: DbOrTx, organizationId: string, key: LedgerKey) {
  const one = async <T>(query: ReturnType<typeof sql>) =>
    (await tx.execute<T & Record<string, unknown>>(query)).rows[0]
  if (key.source === 'receipt') {
    const r = await one<{ number: number | null }>(
      sql`select number from receipts where organization_id = ${organizationId} and id = ${key.id}`,
    )
    const head = `receipt ${ref(r?.number ?? null)}`
    return key.event === 'recorded' ? head : `the reversal of ${head}`
  }
  if (key.source === 'grn') {
    const g = await one<{ reference: string }>(sql`select reference from goods_receipts
      where organization_id = ${organizationId} and id = ${key.id}`)
    const head = `goods received ${g?.reference ?? ''}`.trim()
    return key.event === 'received' ? head : `the reversal of ${head}`
  }
  if (key.source === 'unmatched_money') {
    const u = await one<{ reference: string }>(sql`select t.reference from unmatched_money u
      join paystack_transactions t on t.organization_id = u.organization_id
        and t.id = u.paystack_transaction_id
      where u.organization_id = ${organizationId} and u.id = ${key.id}`)
    return `unmatched money in, ref ${u?.reference ?? ''}`.trim()
  }
  if (key.source === 'paystack_transaction') {
    const t = await one<{ reference: string }>(sql`select reference from paystack_transactions
      where organization_id = ${organizationId} and id = ${key.id}`)
    return `the Paystack fee on ref ${t?.reference ?? ''}`.trim()
  }
  if (key.source === 'paystack_settlement') {
    const st = await one<{ settled_on: string }>(sql`select settled_on::text as settled_on
      from paystack_settlements where organization_id = ${organizationId} and id = ${key.id}`)
    return `the Paystack settlement of ${st?.settled_on ? dueDateText(st.settled_on) : 'a day'}`
  }
  const table = key.source === 'refund' ? sql`refunds` : sql`refund_payments`
  const s = await one<{ number: number }>(sql`select s.number from ${table} x
    join subscriptions s on s.organization_id = x.organization_id and s.id = x.subscription_id
    where x.organization_id = ${organizationId} and x.id = ${key.id}`)
  const sale = subscriptionRef(s?.number ?? 0)
  return key.source === 'refund' ? `the refund due on ${sale}` : `a refund payment on ${sale}`
}

/** Thrown inside the diagnosis so its transaction rolls back with nothing written. */
class Diagnosed extends Error {
  constructor(readonly words: string | null) {
    super('diagnosed')
  }
}

/**
 * For the database's refusal of a line: the first of the key's accounts that is archived,
 * switched off in the company (0090's `journal_lines_valid`), or has no row for the company at all
 * (the `journal_lines_account_fk` foreign key: never switched on there), in words.
 */
async function accountWords(
  db: DbOrTx,
  scope: { organizationId: string; entityId: string },
  key: LedgerKey,
): Promise<string | null> {
  try {
    await db.transaction(async (tx) => {
      const company = await tx.execute<{ name: string }>(sql`select name from entities
        where organization_id = ${scope.organizationId} and id = ${scope.entityId}`)
      const companyName = company.rows[0]?.name ?? 'this company'
      const ctx = { organizationId: scope.organizationId, ...SYSTEM_ACTOR }
      const accounts = await accountsFor(tx, ctx, key)
      if (accounts.length === 0) throw new Diagnosed(null)
      const result = await tx.execute<{ label: string; archived: boolean; absent: boolean }>(sql`
        select a.code || ' ' || a.name as label, a.archived_at is not null as archived,
          c.account_id is null as absent
        from ledger_accounts a
        left join ledger_account_companies c on c.organization_id = a.organization_id
          and c.account_id = a.id and c.entity_id = ${scope.entityId}
        where a.organization_id = ${scope.organizationId}
          and a.id in (${sql.join(
            accounts.map((id) => sql`${id}::uuid`),
            sql`, `,
          )})
          and (a.archived_at is not null or c.account_id is null or c.switched_off_at is not null)
        order by a.code
        limit 1
      `)
      const off = result.rows[0]
      if (!off) throw new Diagnosed(null)
      if (off.archived) throw new Diagnosed(accountArchivedMessage(off.label))
      throw new Diagnosed(
        off.absent
          ? accountNotOnMessage(off.label, companyName)
          : accountSwitchedOffMessage(off.label, companyName),
      )
    })
  } catch (error) {
    if (error instanceof Diagnosed) return error.words
  }
  return null
}

/** Why `key` didn't post, as the page says it. */
export async function stopFor(
  db: DbOrTx,
  scope: { organizationId: string; entityId: string },
  key: LedgerKey,
  error: unknown,
): Promise<Stop> {
  const label = await labelOf(db, scope.organizationId, key)
  const base = { source: key.source, sourceId: key.id, event: key.event, label }
  if (error instanceof ORPCError) {
    const reason = (error.data as { reason?: unknown } | undefined)?.reason
    return {
      ...base,
      code: typeof reason === 'string' ? reason : error.code,
      message: error.message,
    }
  }
  if (
    isGuardViolation(error, 'journal_lines_valid') ||
    isForeignKeyViolation(error, 'journal_lines_account_fk')
  ) {
    const words = await accountWords(db, scope, key)
    if (words) return { ...base, code: 'account_off', message: words }
  }
  return { ...base, code: 'unexpected', message: catchUpUnexpectedMessage(label) }
}

type Stored = { stop: Partial<Stop> | null; started: boolean; finished: boolean; name: string }

/**
 * Stores the stop on the books row in its own transaction (the batch rolled back) and audits it
 * (and logs an unexpected one) once: the same record stopping for the same reason on the next run changes nothing. Takes only
 * the books row, so it can't wait on a posting in flight in the wrong order.
 */
export async function recordStop(
  db: DbOrTx,
  scope: { organizationId: string; entityId: string },
  stop: Stop,
  error?: unknown,
): Promise<void> {
  const changed = await db.transaction(async (tx) => {
    const result = await tx.execute<Stored>(sql`
      select b.catch_up_stop as stop, b.started_at is not null as started,
        b.catch_up_finished_at is not null as finished, e.name
      from books_settings b
      join entities e on e.organization_id = b.organization_id and e.id = b.entity_id
      where b.organization_id = ${scope.organizationId} and b.entity_id = ${scope.entityId}
      for update of b
    `)
    const row = result.rows[0]
    if (!row?.started || row.finished) return false
    const was = row.stop
    if (
      was?.sourceId === stop.sourceId &&
      was.event === stop.event &&
      was.code === stop.code &&
      was.message === stop.message
    ) {
      return false
    }
    await tx.execute(sql`update books_settings
      set catch_up_stopped_at = now(), catch_up_stop = ${JSON.stringify(stop)}::jsonb,
        updated_at = now()
      where organization_id = ${scope.organizationId} and entity_id = ${scope.entityId}`)
    await recordAudit(tx, {
      organizationId: scope.organizationId,
      action: 'finance.books.catch_up_stopped',
      actor: SYSTEM_ACTOR,
      target: { type: 'entity', id: scope.entityId, label: row.name },
      metadata: {
        source: stop.source,
        event: stop.event,
        sourceId: stop.sourceId,
        record: stop.label,
        code: stop.code,
      },
    })
    return true
  })
  // Once per new stop, after it is stored: the alert support watches for (RUNBOOK), with the
  // record's id and the database's code only, never personal data.
  if (changed && stop.code === 'unexpected') {
    logger.error('Catch-up could not post a record', {
      organizationId: scope.organizationId,
      entityId: scope.entityId,
      source: stop.source,
      event: stop.event,
      sourceId: stop.sourceId,
      ...errorSummary(error),
    })
  }
}
