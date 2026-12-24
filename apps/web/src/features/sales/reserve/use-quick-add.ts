import { ORPCError } from '@orpc/client'
import { type ContactMatch, type CreateBuyerInput, needsTimeZone } from '@vento/shared'
import { errorReason } from '@vento/ui/lib/error-data'
import { useState } from 'react'
import { client } from '@/lib/orpc'
import {
  type BuyerField,
  type BuyerFields,
  type BuyerProblems,
  blankBuyer,
  createValues,
  existingValues,
} from '../buyers/buyer-values'
import { probeOf, useDuplicateCheck } from '../buyers/use-duplicate-check'

/** Which problem a changed field settles: the phone's two parts are one field. */
const settles = (key: keyof BuyerFields): BuyerField =>
  key === 'phoneCountry' || key === 'phoneNational' ? 'phone' : key

type Checked = { ok: true; input: CreateBuyerInput } | { ok: false; problems: BuyerProblems }

/**
 * A buyer added on the spot (Reserve and the New subscription flow): name, phone and country,
 * with the Buyers page's live duplicate check (**Use**, **Create anyway** with a reason). The
 * country follows the phone's country code (+234 is Nigeria) until it's chosen. A fixed field's
 * error clears as it's fixed.
 */
export function useQuickAdd() {
  const [fields, setFields] = useState<BuyerFields>(() => {
    const blank = blankBuyer()
    return { ...blank, country: blank.phoneCountry }
  })
  const [countryChosen, setCountryChosen] = useState(false)
  const [left, setLeft] = useState<ReadonlySet<BuyerField>>(new Set())
  const [problems, setProblems] = useState<BuyerProblems & { unresolved?: string }>({})
  const [overriding, setOverriding] = useState(false)
  const [reason, setReason] = useState('')
  const [found, setFound] = useState<ContactMatch[]>([])
  const [using, setUsing] = useState<string | null>(null)
  const live = useDuplicateCheck(probeOf(fields, left, null, undefined))
  const matches = live.matches.length > 0 ? live.matches : found

  function set(patch: Partial<BuyerFields>) {
    const chosen = countryChosen || 'country' in patch
    if ('country' in patch) setCountryChosen(true)
    setFields((f) => {
      const next = { ...f, ...patch }
      if (!chosen && patch.phoneCountry)
        return { ...next, country: patch.phoneCountry, timeZone: '' }
      return next
    })
    if (patch.phoneCountry || patch.phoneNational !== undefined) setFound([])
    setProblems((p) => {
      const next = { ...p, unresolved: undefined }
      for (const key of Object.keys(patch) as (keyof BuyerFields)[]) delete next[settles(key)]
      return next
    })
  }

  /** The new buyer as the API takes it, or the problems to show. */
  function check(): Checked {
    const zone = needsTimeZone(fields.country) && !fields.timeZone
    if (matches.length > 0 && !overriding) {
      const unresolved =
        'This looks like someone you already have. Use them, or choose Create anyway.'
      setProblems((p) => ({ ...p, unresolved }))
      return { ok: false, problems: { phone: unresolved } }
    }
    if (overriding && reason.trim().length < 3) {
      const out = { reason: 'Say why this is a different person' }
      setProblems(out)
      return { ok: false, problems: out }
    }
    const checked = createValues(fields, overriding ? { reason: reason.trim(), matches } : null)
    const out: BuyerProblems = {
      ...(checked.ok ? {} : checked.problems),
      ...(zone ? { timeZone: "Choose the buyer's time zone" } : {}),
    }
    if (!checked.ok || zone) {
      setProblems(out)
      return { ok: false, problems: out }
    }
    return { ok: true, input: checked.input }
  }

  /** The server found a match the live check hadn't: the panel shows it. True when handled. */
  function refused(error: unknown): boolean {
    if (!(error instanceof ORPCError) || errorReason(error) !== 'possible_duplicate') return false
    const data = error.data as { matches?: ContactMatch[] } | undefined
    setFound(data?.matches ?? [])
    return true
  }

  /** **Use {name}**: an existing buyer as is; anyone else gets the buyer role first. */
  async function use(m: ContactMatch): Promise<string | null> {
    if (!m.id) return null
    if (m.buyerSince) return m.id
    const checked = existingValues(m.id, fields)
    if (!checked.ok) return null
    setUsing(m.id)
    try {
      return (await client.sales.buyers.create(checked.input)).id
    } finally {
      setUsing(null)
    }
  }

  return {
    fields,
    set,
    problems,
    leave: (field: BuyerField) => setLeft((s) => (s.has(field) ? s : new Set(s).add(field))),
    matches,
    checking: live.checking,
    overriding,
    setOverriding: (on: boolean) => {
      setOverriding(on)
      setProblems({})
    },
    reason,
    setReason: (r: string) => {
      setReason(r)
      setProblems(({ reason: _, ...rest }) => rest)
    },
    using,
    check,
    refused,
    use,
  }
}

export type QuickAdd = ReturnType<typeof useQuickAdd>
