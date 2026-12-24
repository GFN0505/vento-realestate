import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { CreateSubscriptionOutput, SubscriptionDraft } from '@vento/shared'
import { apiErrorMessage, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useEffect, useState } from 'react'
import { heldUntilText } from '@/features/sales/reserve/hold-words'
import { invalidateSales } from '@/features/sales/units/units-queries'
import { client } from '@/lib/orpc'
import { draftQuery } from '../subscriptions-queries'
import { createInput } from './create-input'
import {
  type Problems,
  type SaleValues,
  STEPS,
  type Step,
  saleOf,
  startValues,
  stepProblems,
} from './sale-values'

/** Which step a refusal belongs on: what was typed stays, the person lands where to fix it. */
const REFUSAL_STEP: Record<string, Step> = {
  prices_changed: 'price',
  discount_above_list: 'price',
  discount_pending: 'unit',
  fx_needed: 'price',
  fx_date_invalid: 'price',
  reason_required: 'review',
  plan_changed: 'plan',
  template_retired: 'plan',
  schedule_invalid: 'plan',
  buyer_archived: 'buyer',
}

type Ids = { unitId: string | undefined; buyerId: string | undefined; planId?: string }

/**
 * The New subscription flow's state (plan §8): the draft for the unit and buyer, the values typed,
 * the step, each step's problems, and create. Every refusal keeps the input and goes to the step
 * that can fix it; `prices_changed` reloads the draft and shows the new price on Price.
 */
export function useFlow({ unitId, buyerId, planId }: Ids) {
  const queryClient = useQueryClient()
  const draft = useQuery({ ...draftQuery(unitId ?? '', buyerId), enabled: Boolean(unitId) })
  const d = draft.data
  const [values, setValues] = useState<SaleValues | null>(null)
  const [step, setStep] = useState<Step>(unitId ? (buyerId ? 'price' : 'buyer') : 'unit')
  const [problems, setProblems] = useState<Problems>({})
  const [refusal, setRefusal] = useState<{ step: Step; message: string } | null>(null)
  const [pending, setPending] = useState(false)
  const [done, setDone] = useState<CreateSubscriptionOutput | null>(null)

  // The first draft sets the defaults; a buyer picked later brings their currency and email.
  const draftKey = d ? `${d.unit.id}:${d.buyer?.id ?? ''}` : null
  const [seenKey, setSeenKey] = useState<string | null>(null)
  useEffect(() => {
    if (!d || draftKey === seenKey) return
    setSeenKey(draftKey)
    setValues((v) =>
      v?.planId && d.plans.some((p) => p.id === v.planId)
        ? keepBuyer(v, d)
        : startValues(d, planId),
    )
  }, [d, draftKey, seenKey, planId])

  // A unit or buyer picked settles the step's "Choose the …" (PR 6 review: errors clear once fixed).
  useEffect(() => {
    if (unitId || buyerId) setProblems(({ unit: _u, buyer: _b, ...rest }) => rest)
  }, [unitId, buyerId])

  const sale = d && values ? saleOf(d, values) : null
  const blocked = d ? blockedWords(d) : null
  const set = (patch: Partial<SaleValues>) => {
    setValues((v) => (v ? { ...v, ...patch } : v))
    setProblems({})
  }

  const check = (s: Step) => (d && values && sale ? stepProblems(s, d, values, sale) : {})
  const next = () => {
    if (blocked && (step === 'unit' || step === 'buyer')) return
    if (step === 'buyer' && !buyerId) return setProblems({ buyer: 'Choose the buyer' })
    if (step === 'unit' && !unitId) return setProblems({ unit: 'Choose the unit' })
    const found = check(step)
    if (Object.keys(found).length > 0) return setProblems(found)
    setRefusal(null)
    const i = STEPS.indexOf(step)
    setStep(STEPS[Math.min(i + 1, STEPS.length - 1)] as Step)
  }
  const back = () => setStep(STEPS[Math.max(STEPS.indexOf(step) - 1, 0)] as Step)

  async function create() {
    if (pending || !d || !values || !sale || !unitId || !buyerId) return
    const found = check('review')
    if (Object.keys(found).length > 0) return setProblems(found)
    if (!connection.isOnline()) return setRefusal({ step: 'review', message: OFFLINE_SAVE_ERROR })
    setPending(true)
    setRefusal(null)
    try {
      const out = await client.sales.subscriptions.create(
        createInput(d, values, sale, { unitId, contactId: buyerId }),
      )
      invalidateSales(queryClient)
      setDone(out)
    } catch (error) {
      const reason = errorReason(error) ?? ''
      const to = REFUSAL_STEP[reason] ?? (reason ? 'unit' : 'review')
      if (reason === 'prices_changed' || to === 'unit' || to === 'plan') void draft.refetch()
      setRefusal({ step: to, message: apiErrorMessage(error) })
      setStep(to)
    } finally {
      setPending(false)
    }
  }

  return {
    draft,
    d,
    values,
    sale,
    blocked,
    step,
    setStep,
    set,
    problems,
    refusal,
    pending,
    done,
    next,
    back,
    create,
  }
}

/** Why this unit can't be sold to this buyer now (blocked land, no price, someone's hold…). */
function blockedWords(d: SubscriptionDraft): string | null {
  if (d.refusal) return d.refusal.message
  if (d.heldFor) {
    const until = heldUntilText(d.heldFor.until)
    const by = d.heldFor.byName
    return `${d.unit.number} is reserved for ${d.heldFor.name} by ${by} until ${until}. Ask ${by.split(' ')[0]} to release it, or pick another unit.`
  }
  if (!d.priceList || !d.listPrice) return `${d.unit.number} has no price on a current list.`
  if (d.plans.length === 0)
    return `No payment plan is offered on ${d.unit.projectName}. Add one in Settings → Payment plans.`
  return null
}

function keepBuyer(v: SaleValues, d: SubscriptionDraft): SaleValues {
  const currency = d.buyer?.defaultCurrency ?? v.currency
  const changed = currency !== v.currency
  return {
    ...v,
    currency,
    fx: changed ? startValues(d).fx : v.fx,
    emailLetter: Boolean(d.buyer?.emailMasked),
  }
}

export type Flow = ReturnType<typeof useFlow>
