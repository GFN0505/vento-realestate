import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { contactEmail, toE164 } from '@vento/shared'
import { client, orpc } from '@/lib/orpc'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import type { BuyerField, BuyerFields } from './buyer-values'

/** What the duplicate check asks about: only keys that are complete, and new or changed. */
export type MatchProbe = { phone?: string; email?: string; rcNumber?: string; excludeId?: string }

const DEBOUNCE_MS = 400

/**
 * The keys worth checking (owner answer 11): a field counts once it has been left (blurred) at
 * least once and holds a complete value: an E.164 phone, a well-formed email, an RC number. On an
 * edit, an unchanged key isn't checked again. Null when there's nothing to ask.
 */
export function probeOf(
  f: BuyerFields,
  left: ReadonlySet<BuyerField>,
  initial: BuyerFields | null,
  excludeId: string | undefined,
): MatchProbe | null {
  const probe: MatchProbe = {}
  const phone = toE164(f.phoneCountry, f.phoneNational)
  const before = initial && toE164(initial.phoneCountry, initial.phoneNational)
  if (left.has('phone') && phone && phone !== before) probe.phone = phone
  const email = contactEmail.safeParse(f.email)
  if (left.has('email') && email.success && email.data && email.data !== initial?.email) {
    probe.email = email.data
  }
  const rc = f.rcNumber.trim()
  if (f.kind === 'company' && left.has('rcNumber') && rc.length >= 4 && rc !== initial?.rcNumber) {
    probe.rcNumber = rc
  }
  if (!probe.phone && !probe.email && !probe.rcNumber) return null
  if (excludeId) probe.excludeId = excludeId
  return probe
}

/**
 * The live duplicate check (plan §2): asks once the probe has settled for 400 ms, keeps the
 * last answer on screen while a new one loads, and never retries (the server checks again on
 * save, and a refusal there brings the same panel back).
 */
export function useDuplicateCheck(probe: MatchProbe | null) {
  const key = probe ? JSON.stringify(probe) : null
  const settledKey = useDebouncedValue(key, DEBOUNCE_MS)
  const settled: MatchProbe | null = settledKey ? JSON.parse(settledKey) : null
  const query = useQuery({
    queryKey: orpc.sales.contacts.match.queryKey({ input: settled ?? {} }),
    queryFn: ({ signal }) => client.sales.contacts.match(settled ?? {}, { signal }),
    enabled: settled !== null,
    staleTime: 60_000,
    retry: false,
    placeholderData: keepPreviousData,
  })
  const current = key !== null && key === settledKey
  return {
    /** Matches for the values on screen now (none while they're incomplete). */
    matches: current && !query.isPlaceholderData ? (query.data?.matches ?? []) : [],
    checking: key !== null && (!current || query.isFetching),
  }
}
