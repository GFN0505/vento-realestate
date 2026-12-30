import { keepPreviousData, type QueryClient } from '@tanstack/react-query'
import type {
  CreditNoteRow,
  PeriodPaymentsInput,
  RemitStartInput,
  TaxesMonth,
  WhtPeriodKey,
} from '@vento/shared'
import { uuidParam } from '@vento/ui/lib/search-params'
import { orpc } from '@/lib/orpc'

/*
 * Taxes' reads (Finance slice 10 plan §5), shared by the page, its sheets and the route's loader.
 * No copy here: the loader imports it. A month with credit notes being sent is read again every
 * 3 seconds, slower after a while and not at all after 2 minutes (plan §5 "Email credit notes"):
 * a stuck queue never keeps a phone polling.
 */

const STALE_MS = 30_000
export const POLL_MS = 3_000
/** Polls slow down every 20 seconds (3 s, 6 s, 12 s, then 15 s) and stop after 2 minutes. */
const POLL_SLOWER_MS = 20_000
const POLL_MAX_MS = 15_000
export const POLL_FOR_MS = 120_000
const pollingSince = new Map<string, number>()

/** The next poll for a read that is (or isn't) waiting on emails, or false to stop. */
export function pollEvery(hash: string, sending: boolean, now = Date.now()): number | false {
  if (!sending) {
    pollingSince.delete(hash)
    return false
  }
  const since = pollingSince.get(hash) ?? now
  pollingSince.set(hash, since)
  const waited = now - since
  if (waited >= POLL_FOR_MS) return false
  return Math.min(POLL_MS * 2 ** Math.floor(waited / POLL_SLOWER_MS), POLL_MAX_MS)
}

/** Emails were just queued: polling starts afresh. */
export const restartPolling = () => pollingSince.clear()
export const TAX_PAYMENTS_PAGE_SIZE = 20
export const CREDIT_NOTES_PAGE_SIZE = 20

export type TaxesDeps = { entity?: string; month?: string }

export const taxesMonthInput = (deps: TaxesDeps) => ({
  entityId: uuidParam(deps.entity),
  month: deps.month,
})

/** Credit notes are being sent somewhere in the month. */
export const sendingIn = (month: TaxesMonth | undefined): boolean =>
  month?.companies.some((c) =>
    c.periods.some((p) => p.remittances.some((r) => r.creditNotes.queued > 0)),
  ) ?? false

export function taxesMonthQuery(deps: TaxesDeps) {
  return orpc.finance.taxes.month.queryOptions({
    input: taxesMonthInput(deps),
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
    refetchInterval: (q) => pollEvery(q.queryHash, sendingIn(q.state.data)),
  })
}

/** Not awaited by the loader: the skeleton shows at once; a failure shows Try again in place. */
export function prefetchTaxes(queryClient: QueryClient, deps: TaxesDeps) {
  void queryClient.prefetchQuery(taxesMonthQuery(deps))
}

export function periodPaymentsQuery(input: PeriodPaymentsInput) {
  return orpc.finance.taxes.payments.queryOptions({
    input,
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
  })
}

const queued = (items: readonly CreditNoteRow[] | undefined) =>
  items?.some((n) => n.email === 'queued') ?? false

export function creditNotesQuery(remittanceId: string, page: number) {
  return orpc.finance.taxes.creditNotes.queryOptions({
    input: { remittanceId, page, pageSize: CREDIT_NOTES_PAGE_SIZE },
    staleTime: STALE_MS,
    retry: 1,
    placeholderData: keepPreviousData,
    refetchInterval: (q) => pollEvery(q.queryHash, queued(q.state.data?.items)),
  })
}

/**
 * What Record remittance opens with, on the day picked: read fresh on opening, then only for a
 * new day or a refusal's refresh. Never by itself: the figure on the button is what goes.
 */
export function remitStartQuery(input: RemitStartInput) {
  return orpc.finance.taxes.remitStart.queryOptions({
    input,
    staleTime: 0,
    retry: 1,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
}

/** The period's key, as every Taxes procedure takes it. */
export const keyInput = (k: WhtPeriodKey) => ({
  entityId: k.entityId,
  month: k.month,
  authority: k.authority,
  state: k.state,
})

/**
 * After a remittance, its reversal or an email: Taxes, and what reads WHT elsewhere (the
 * overview's Taxes due next, Home's rows, a bill's payments, the books).
 */
export function invalidateTaxes(queryClient: QueryClient, wider = false) {
  void queryClient.invalidateQueries({ queryKey: orpc.finance.taxes.key() })
  if (!wider) return
  void queryClient.invalidateQueries({ queryKey: orpc.finance.overview.key() })
  void queryClient.invalidateQueries({ queryKey: orpc.finance.home.key() })
  void queryClient.invalidateQueries({ queryKey: orpc.finance.bills.key() })
  void queryClient.invalidateQueries({ queryKey: orpc.accounting.key() })
}
