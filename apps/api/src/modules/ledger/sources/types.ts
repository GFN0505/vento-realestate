import type { LedgerEvent, LedgerSource } from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import type { Books } from '../books'
import type { DraftLine } from '../lines'

/** A posting key: each posts once (decision 0056). */
export type LedgerKey = { source: LedgerSource; id: string; event: LedgerEvent }

/** What a builder makes of a key: an entry, or nothing to post. */
export type Built =
  | { kind: 'empty'; event: LedgerEvent }
  /**
   * Inside the opening balances (dated on or before the start): a `covered` link, no entry, as
   * openings/cover.ts writes at the start for what existed then (Paystack's unmatched money).
   */
  | { kind: 'covered'; event: LedgerEvent }
  | {
      kind: 'entry'
      /** Usually the key's; a reversal of a covered receipt is `reversed_covered`. */
      event: LedgerEvent
      entryDate: string
      description: string
      reversesEntryId: string | null
      reason: string | null
      approvalRequestId: string | null
      lines: DraftLine[]
    }

/**
 * One source type: the table its company is read from, and its builder. The builder gets the
 * company's books (read FOR SHARE, started): goods received date themselves from them (0063).
 */
export type LedgerSourceDef = {
  table: string
  build(tx: DbOrTx, organizationId: string, key: LedgerKey, books: Books): Promise<Built>
}

/** The fields an entry made fresh from its source carries besides its lines. */
export const fresh = { reversesEntryId: null, reason: null, approvalRequestId: null } as const
