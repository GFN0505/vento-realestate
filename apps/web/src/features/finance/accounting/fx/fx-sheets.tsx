import type { FxRateRow } from '@vento/shared'
import { useEffect, useState } from 'react'
import type { FxSearch } from './fx-search'
import { rowMenuItems } from './rate-row-menu'
import { RateSheet } from './rate-sheet'
import type { RateValues } from './rate-values'
import type { useFxAddress } from './use-fx-address'
import { WithdrawSheet } from './withdraw-sheet'

export type FxSheetsProps = {
  search: FxSearch
  /** The list's rows as read now; undefined while it loads. */
  rows: readonly FxRateRow[] | undefined
  /** The list answered for the address as it is (not the previous filters' rows). */
  settled: boolean
  canAdd: boolean
  canChange: boolean
  address: ReturnType<typeof useFxAddress>
}

/**
 * The sheets over FX rates, in their own chunk; each opens from the address. Correct and
 * Withdraw find their rate in the list; one that isn't there (another page, removed meanwhile)
 * or that this person can't change is taken out of the address.
 */
export function FxSheets({ search, rows, settled, canAdd, canChange, address }: FxSheetsProps) {
  const { sheet } = search
  const found = search.rate ? (rows?.find((r) => r.id === search.rate) ?? null) : null
  // The last rate a sheet showed stays while the list reads again, so a sheet never unmounts
  // under the person; a newer version of it replaces it.
  const [kept, setKept] = useState<FxRateRow | null>(found)
  if (found && found !== kept) setKept(found)
  // Add's Correct it: the rate and note typed there, for that rate's sheet.
  const [carried, setCarried] = useState<Carried | null>(null)
  const row = found ?? (kept?.id === search.rate ? kept : null)
  const items = row ? rowMenuItems(row, canChange) : null
  const forRate = sheet === 'correct' || sheet === 'withdraw'
  // "Already a rate" that a record used: Withdraw is what can be done with it.
  const toWithdraw =
    sheet === 'correct' && row !== null && carried?.id === row.id && items?.withdraw === true
  // Only what the row's ⋯ would offer opens, from a link or otherwise. Decided as the sheet
  // opens: a refusal later (withdrawn meanwhile) is said inside it, not by closing it.
  const key = `${sheet}:${search.rate}`
  const [decided, setDecided] = useState<{ key: string; ok: boolean } | null>(null)
  const offeredNow = (sheet === 'correct' ? items?.correct : items?.withdraw) === true
  if (forRate && row && !toWithdraw && decided?.key !== key) setDecided({ key, ok: offeredNow })
  const offered = decided?.key === key ? decided.ok : offeredNow
  const refused =
    (sheet === 'add' && !canAdd) ||
    (forRate && !canChange) ||
    (forRate && row !== null && !offered && !toWithdraw)
  const missing = forRate && settled && found === null && kept?.id !== search.rate
  const { dropSheet, switchTo } = address
  useEffect(() => {
    if (toWithdraw && row) switchTo('withdraw', { rate: row.id })
    else if (refused || missing) dropSheet()
  }, [toWithdraw, row, refused, missing, dropSheet, switchTo])
  const preset = {
    currency: search.newCurrency,
    date: search.newDate,
    source: search.newSource,
  }
  const correctIt = (rate: string, typed: RateValues) => {
    setCarried({ id: rate, rate: typed.rate, note: typed.note })
    switchTo('correct', { rate, show: typed })
  }
  return (
    <>
      <RateSheet
        open={sheet === 'add' && canAdd}
        row={null}
        preset={preset}
        canChange={canChange}
        onClose={address.close}
        onCorrectIt={correctIt}
        onWithdraw={() => {}}
      />
      <RateSheet
        // A fresh sheet per rate: what was typed for one never shows on another.
        key={row?.id ?? 'none'}
        open={sheet === 'correct' && canChange && row !== null && offered && !toWithdraw}
        row={row}
        carried={carried?.id === row?.id ? (carried ?? undefined) : undefined}
        canChange={canChange}
        onClose={address.close}
        onCorrectIt={correctIt}
        onWithdraw={(r) => switchTo('withdraw', { rate: r.id })}
      />
      <WithdrawSheet
        open={sheet === 'withdraw' && canChange && offered}
        row={sheet === 'withdraw' ? row : null}
        onClose={address.close}
        onCorrectIt={(r) => switchTo('correct', { rate: r.id })}
        onAddRight={(r) =>
          address.open('add', { preset: { currency: r.currency, date: r.date, source: r.source } })
        }
      />
    </>
  )
}

type Carried = Pick<RateValues, 'rate' | 'note'> & { id: string }
