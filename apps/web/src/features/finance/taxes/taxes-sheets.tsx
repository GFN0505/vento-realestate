import { Decimal, type TaxesMonth } from '@vento/shared'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { LazyRemit } from './remit-lazy'
import { LazyReverseRemittance } from './reverse-remittance-lazy'
import { parsePeriodToken, periodToken, samePeriod, type TaxesSearch } from './taxes-search'
import { TAXES_COPY } from './taxes-words'
import { useTaxesAddress } from './use-taxes-address'

type Props = {
  month: TaxesMonth
  search: TaxesSearch
  /** The month on screen is the one asked for, not the last one kept while it loads. */
  settled: boolean
}

/** The first period anyone could remit now: ⌘K's Record WHT remittance opens on it. */
function firstToRemit(month: TaxesMonth) {
  for (const c of month.companies) {
    const p = c.periods.find((x) => x.can.remit && new Decimal(x.left).gt(0))
    if (p) return p
  }
  return null
}

/**
 * Taxes' sheets in the address: Record remittance (`?sheet=remit&period=`) and Reverse remittance
 * (`?sheet=reverse&remittance=`), each its own chunk. One that can't open now drops from the
 * address, saying why. Nothing is decided on a month still loading: ⌘K from another month waits
 * for the month it lands on.
 */
export function TaxesSheets({ month, search, settled }: Props) {
  const address = useTaxesAddress()
  const canRecord = can(useEffectiveAccess().permissions, 'finance', 'create')
  const ref = parsePeriodToken(search.period)
  const remitting = search.sheet === 'remit'
  const periods = month.companies.flatMap((c) => c.periods.map((p) => ({ company: c, period: p })))
  const shown = ref ? periods.find((x) => samePeriod(x.period.key, ref)) : undefined
  const companyName =
    shown?.company.name ?? month.companies.find((c) => c.entityId === ref?.entityId)?.name ?? null
  const reversing = periods
    .flatMap((x) => x.period.remittances.map((r) => ({ ...x, remittance: r })))
    .find((x) => x.remittance.id === search.remittance)
  const canReverse =
    reversing?.period.can.reverse === true && reversing.remittance.reversal === null
  // A period named that this month has, with WHT left, for someone who may record.
  const canRemit =
    canRecord && shown?.period.can.remit === true && new Decimal(shown.period.left).gt(0)

  // Each sheet is decided once per opening, on the settled month, and then stays open whatever
  // the next read says (what was typed is never lost); closing lets the next opening decide.
  const decided = useRef<string | null>(null)
  const [openFor, setOpenFor] = useState<string | null>(null)
  const opening = search.sheet
    ? `${search.sheet}:${search.period ?? search.remittance ?? ''}`
    : null
  if (!opening) decided.current = null
  if (!opening && openFor !== null) setOpenFor(null)
  useEffect(() => {
    if (!settled || !opening || decided.current === opening) return
    if (remitting && !ref) {
      // ⌘K's Record WHT remittance: the first period to remit, or say there's none.
      decided.current = opening
      const first = canRecord ? firstToRemit(month) : null
      if (first) address.pickRemit(periodToken(first.key))
      else {
        toast(TAXES_COPY.nothingToRemit)
        address.closeSheet()
      }
      return
    }
    decided.current = opening
    if ((remitting && canRemit) || (search.sheet === 'reverse' && canReverse)) {
      setOpenFor(opening)
    } else if (remitting) {
      // Already remitted, another month's, or no permission: drop it rather than open empty.
      if (canRecord && shown) toast(TAXES_COPY.nothingToRemit)
      address.closeSheet()
    } else {
      // Reversed, waiting, or no permission: drop it, saying why when it waits.
      if (reversing?.remittance.reversal?.state === 'waiting') {
        toast('A reversal of this remittance is already waiting for approval.')
      }
      address.closeSheet()
    }
  }, [
    settled,
    opening,
    remitting,
    ref,
    canRecord,
    canRemit,
    canReverse,
    shown,
    reversing,
    month,
    search.sheet,
    address,
  ])

  return (
    <>
      <LazyRemit
        open={remitting && ref !== null && openFor === opening}
        periodKey={ref ? { ...ref, month: month.month } : null}
        companyName={companyName}
        onClose={address.closeSheet}
      />
      <LazyReverseRemittance
        open={search.sheet === 'reverse' && reversing !== undefined && openFor === opening}
        remittance={reversing?.remittance ?? null}
        entityId={reversing?.period.key.entityId ?? ''}
        authorityLabel={reversing?.period.authorityLabel ?? ''}
        onClose={address.closeSheet}
      />
    </>
  )
}
