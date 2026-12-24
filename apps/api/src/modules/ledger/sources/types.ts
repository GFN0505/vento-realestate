import type { LedgerEvent, LedgerSource } from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import type { DraftLine } from '../lines'

/** A posting key: each posts once (decision 0056). */
export type LedgerKey = { source: LedgerSource; id: string; event: LedgerEvent }

/** What a builder makes of a key: an entry, or nothing to post. */
export type Built =
  | { kind: 'empty'; event: LedgerEvent }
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

/** One source type: the table its company is read from, and its builder. */
export type LedgerSourceDef = {
  table: string
  build(tx: DbOrTx, organizationId: string, key: LedgerKey): Promise<Built>
}

/** The fields an entry made fresh from its source carries besides its lines. */
export const fresh = { reversesEntryId: null, reason: null, approvalRequestId: null } as const
