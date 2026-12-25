import type { BooksStatus, BooksViewState } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'

// What every ledger view says about a company's books (Finance slice 4 plan §2 "Books status"):
// read from `books_settings` without a lock, display only. Not started → sent → posting → ready,
// or stopped while the catch-up waits for a fix. A company with no settings row yet (the ledger
// was never opened) hasn't started.

export type Company = { id: string; name: string }

type Raw = {
  entity_id: string
  ledger_start_on: string | null
  opening_sent_at: string | Date | null
  started_at: string | Date | null
  locked_through: string | null
  catch_up_total: number | null
  catch_up_done: number
  catch_up_through: string | null
  catch_up_finished_at: string | Date | null
  catch_up_stopped_at: string | Date | null
  catch_up_stop: { label?: string; message?: string } | null
}

const iso = (v: string | Date) => new Date(v).toISOString()

function stateOf(r: Raw | undefined): BooksViewState {
  if (!r?.started_at) return r?.opening_sent_at ? 'sent' : 'not_started'
  if (r.catch_up_stopped_at) return 'stopped'
  return r.catch_up_finished_at ? 'ready' : 'posting'
}

export function toBooksStatus(company: Company, r: Raw | undefined): BooksStatus {
  const state = stateOf(r)
  const started = r?.started_at ? r : null
  const stop = started?.catch_up_stop
  return {
    entityId: company.id,
    companyName: company.name,
    state,
    ledgerStartOn: r?.ledger_start_on ?? null,
    lockedThrough: r?.locked_through ?? null,
    catchUp: started
      ? {
          total: started.catch_up_total ?? 0,
          done: started.catch_up_done,
          through: started.catch_up_through,
          finished: started.catch_up_finished_at !== null,
          stopped:
            started.catch_up_stopped_at && stop
              ? {
                  at: iso(started.catch_up_stopped_at),
                  label: stop.label ?? '',
                  message: stop.message ?? '',
                }
              : null,
        }
      : null,
  }
}

/** Each company's status, in one query. */
export async function booksStatuses(
  tx: DbOrTx,
  organizationId: string,
  companies: readonly Company[],
): Promise<Map<string, BooksStatus>> {
  if (companies.length === 0) return new Map()
  const ids = sql.join(
    companies.map((c) => sql`${c.id}::uuid`),
    sql`, `,
  )
  const result = await tx.execute<Raw>(sql`
    select entity_id, ledger_start_on::text, opening_sent_at, started_at, locked_through::text,
      catch_up_total, catch_up_done, catch_up_through::text, catch_up_finished_at,
      catch_up_stopped_at, catch_up_stop
    from books_settings
    where organization_id = ${organizationId} and entity_id in (${ids})
  `)
  const rows = new Map(result.rows.map((r) => [r.entity_id, r]))
  return new Map(companies.map((c) => [c.id, toBooksStatus(c, rows.get(c.id))]))
}

/** One company's status. */
export async function booksStatus(
  tx: DbOrTx,
  organizationId: string,
  company: Company,
): Promise<BooksStatus> {
  const all = await booksStatuses(tx, organizationId, [company])
  const status = all.get(company.id)
  if (!status) throw new Error('ledger: no status for the company')
  return status
}
