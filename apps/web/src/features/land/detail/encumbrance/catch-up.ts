import type { QueryClient } from '@tanstack/react-query'
import type { ParcelDetail } from '@vento/shared'
import { apiErrorMessage, errorReason } from '@vento/ui/lib/api-errors'
import { toast } from 'sonner'
import { parcelQuery, refreshParcel } from '../../parcels-queries'

/**
 * Refusals that mean the page is behind: someone saved, asked, cleared or archived first. The
 * parcel is fetched again so the card, banner and sheets show what's true now.
 */
const BEHIND = new Set([
  'stale',
  'approval_pending',
  'clearing_pending',
  'encumbrance_cleared',
  'parcel_archived',
  'entity_archived',
])

export function isBehind(error: unknown): boolean {
  const reason = errorReason(error)
  return reason !== null && BEHIND.has(reason)
}

/** The latest parcel, put in the cache; null when it couldn't load (the refusal still shows). */
export async function catchUpParcel(
  queryClient: QueryClient,
  parcelId: string,
): Promise<ParcelDetail | null> {
  const latest = await queryClient
    .fetchQuery({ ...parcelQuery(parcelId), staleTime: 0 })
    .catch(() => null)
  if (latest) refreshParcel(queryClient, latest)
  return latest
}

/**
 * Whether the sheet still has something to work on after catching up. When it doesn't, the
 * sheet closes and the refusal moves to a toast, so the reason isn't lost with the sheet.
 */
export function stillOpen(
  latest: ParcelDetail | null,
  encumbranceId: string | null,
  usable: (enc: ParcelDetail['encumbrances'][number]) => boolean,
): boolean {
  if (!latest) return true
  if (latest.readOnly !== null) return false
  if (encumbranceId === null) return true
  const fresh = latest.encumbrances.find((e) => e.id === encumbranceId)
  return fresh !== undefined && usable(fresh)
}

export function toastRefusal(error: unknown) {
  toast(apiErrorMessage(error))
}
