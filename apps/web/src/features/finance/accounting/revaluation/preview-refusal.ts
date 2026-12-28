import { ORPCError } from '@orpc/client'
import { FX_CURRENCIES, type FxCurrency } from '@vento/shared'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { errorReason, isNotFound } from '@vento/ui/lib/error-data'
import { REVALUATION_COPY } from './revaluation-words'

/** A read that failed: the server's words when it refused, else the connection's. */
export function refusalText(error: unknown, fallback: string): string {
  if (isNotFound(error)) return REVALUATION_COPY.notFound
  return errorReason(error) ? apiErrorMessage(error) : fallback
}

/**
 * The currency whose picked rate the server no longer offers (`rate_not_offered`, "That GBP rate
 * can't revalue …"), so the page drops that pick; undefined for any other failure, null when the
 * words don't name one, or the pick isn't a rate id at all (every pick goes).
 */
export function deadPick(error: unknown): FxCurrency | null | undefined {
  // A pick that isn't a rate id at all (an edited link) fails the input's own check: no reason.
  if (error instanceof ORPCError && error.code === 'BAD_REQUEST' && !errorReason(error)) {
    return null
  }
  if (errorReason(error) !== 'rate_not_offered') return undefined
  const words = apiErrorMessage(error)
  return FX_CURRENCIES.find((c) => words.startsWith(`That ${c} rate`)) ?? null
}
