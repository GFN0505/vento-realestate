import { ORPCError } from '@orpc/client'
import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { type ContactDetail, type ContactMatch, needsTimeZone } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useState } from 'react'
import { toast } from 'sonner'
import { contactQuery } from '@/features/contacts/contacts-queries'
import { client } from '@/lib/orpc'
import {
  type BuyerField,
  type BuyerFields,
  type BuyerProblems,
  createValues,
  existingValues,
  keptLine,
  type Override,
  updateValues,
} from './buyer-values'
import { invalidateBuyers } from './buyers-queries'

export type SheetMode = 'add' | 'edit' | 'add-role'

/** Refusals that belong beside a field, in the server's words. */
const FIELD_REASONS: Record<string, BuyerField> = {
  rc_number_taken: 'rcNumber',
  name_taken: 'name',
  time_zone_needed: 'timeZone',
  phone_invalid: 'phone',
  country_needed: 'country',
}

function matchesOf(error: unknown): ContactMatch[] | null {
  if (!(error instanceof ORPCError) || errorReason(error) !== 'possible_duplicate') return null
  const data = error.data as { matches?: ContactMatch[] } | undefined
  return data?.matches ?? []
}

/** A time zone is asked only where the country has several, and then it's needed. */
function zoneProblem(f: BuyerFields): BuyerProblems {
  return needsTimeZone(f.country) && !f.timeZone ? { timeZone: "Choose the buyer's time zone" } : {}
}

type Options = {
  mode: SheetMode
  /** The contact as this sheet last read it (edit and add-role). */
  base: ContactDetail | null
  show: (problems: BuyerProblems) => void
  /** Matches the server found on save, which the live check hadn't shown. */
  onMatches: (matches: ContactMatch[]) => void
  saved: () => void
  onClose: () => void
}

/**
 * Saving the buyer sheet: Add buyer, Edit buyer, Add as buyer and **Use {name}**. Input stays
 * on any failure; a refusal goes beside its field, a duplicate brings the panel back, and a save
 * someone else made first offers **Check the latest**.
 */
export function useBuyerSave({ mode, base, show, onMatches, saved, onClose }: Options) {
  const queryClient = useQueryClient()
  const router = useRouter()
  const [pending, setPending] = useState(false)
  const [using, setUsing] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [stale, setStale] = useState(false)

  function refused(caught: unknown) {
    const matches = matchesOf(caught)
    if (matches) return onMatches(matches)
    const field = FIELD_REASONS[errorReason(caught) ?? '']
    if (field && caught instanceof Error) return show({ [field]: caught.message })
    setStale(errorReason(caught) === 'stale')
    setError(caught)
  }

  /** Lands on the buyer's page, the sheet's entry replaced so Back returns to the list. */
  function openBuyer(id: string) {
    void router.navigate({
      to: '/contacts/{-$contactId}',
      params: { contactId: id },
      search: { from: 'buyers' },
      replace: true,
    })
  }

  async function run<T>(job: () => Promise<T>): Promise<T | null> {
    setError(null)
    if (!connection.isOnline()) {
      setError(new Error(OFFLINE_SAVE_ERROR))
      return null
    }
    try {
      return await job()
    } catch (caught) {
      refused(caught)
      return null
    }
  }

  async function submit(fields: BuyerFields, initial: BuyerFields, override: Override) {
    const zone = zoneProblem(fields)
    if (mode === 'add-role' && base) return existing(base.id, fields, null)
    const checked =
      mode === 'edit' && base
        ? updateValues(initial, fields, base, override)
        : createValues(fields, override)
    if (!checked.ok || zone.timeZone)
      return show({ ...(checked.ok ? {} : checked.problems), ...zone })
    show({})
    setPending(true)
    const result = await run(() =>
      mode === 'edit' && base && 'id' in checked.input
        ? client.sales.buyers.update(checked.input)
        : client.sales.buyers.create(
            checked.input as Parameters<typeof client.sales.buyers.create>[0],
          ),
    )
    setPending(false)
    if (!result) return
    queryClient.setQueryData(contactQuery(result.id).queryKey, result)
    invalidateBuyers(queryClient)
    saved()
    onClose()
    if (mode === 'edit') return void toast.success('Buyer saved')
    toast.success(`${result.name} added as a buyer`, {
      action: { label: 'Open', onClick: () => openBuyer(result.id) },
    })
  }

  /** **Use {name}** or **Add as buyer**: fills only blanks, then says what it kept. */
  async function existing(contactId: string, fields: BuyerFields, match: ContactMatch | null) {
    const zone = zoneProblem(fields)
    if (!fields.country && !match) return show({ country: 'Choose the country of residence' })
    const checked = existingValues(contactId, fields)
    if (!checked.ok || zone.timeZone)
      return show({ ...(checked.ok ? {} : checked.problems), ...zone })
    setUsing(contactId)
    setPending(true)
    const result = await run(() => client.sales.buyers.create(checked.input))
    setUsing(null)
    setPending(false)
    if (!result) return
    queryClient.setQueryData(contactQuery(result.id).queryKey, result)
    invalidateBuyers(queryClient)
    saved()
    toast.success(`${result.name} added as a buyer`, { description: keptLine(result.kept) })
    if (mode === 'add-role') onClose()
    else openBuyer(result.id)
  }

  return {
    pending,
    using,
    error,
    stale,
    setStale,
    setError,
    submit,
    use: (match: ContactMatch, fields: BuyerFields) =>
      match.id ? existing(match.id, fields, match) : undefined,
  }
}
