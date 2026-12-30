import type { ExportScheduleInput } from '@vento/shared'
import { client } from '@/lib/orpc'
import { useBooksExport } from '../accounting/use-books-export'
import { TAXES_COPY } from './taxes-words'

/**
 * **Export schedule** (owner Q4: CSV, as the ledger's exports): Finance export, with two-step; the
 * server's refusals say so in its words. The file is the server's ("wht-schedule-nrs-2026-12.csv").
 */
export function useScheduleExport() {
  return useBooksExport<ExportScheduleInput>({
    read: (input) => client.finance.taxes.exportSchedule(input),
    name: (input) =>
      `wht-schedule-${input.state ? input.state.toLowerCase().replace(/\s+/g, '-') : 'nrs'}-${input.month}.csv`,
    done: TAXES_COPY.exported,
    limit: TAXES_COPY.exportLimit,
  })
}
