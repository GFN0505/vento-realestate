import {
  Decimal,
  type FxRateSource,
  type RateRef,
  type ReceiptDraft,
  rateDifferencePercent,
} from '@vento/shared'
import type { RecordValues } from './record-values'

/*
 * The rate Record receipt offers a foreign receipt (Finance slice 7 plan §7, decision 0077): the
 * CBN rate for the received-on day (or the latest in the 7 days before), else the last rate used,
 * as before. What the person typed is compared with it: "Edited", and "differs from CBN by 2.1%"
 * when the CBN rate was offered. Decimal strings only.
 */

export type Fx = NonNullable<RecordValues['fx']>

export type FxBase =
  /** Finance's CBN rate for the day, labelled "CBN · Thu 31 Dec 2026". */
  | { kind: 'cbn'; id: string; rate: string; source: FxRateSource; date: string; label: string }
  /** The last receipt's rate in this currency, or the sale's. */
  | { kind: 'last'; rate: string; source: FxRateSource; date: string }

export function baseOf(cbn: RateRef | null, last: ReceiptDraft['lastRate']): FxBase | null {
  if (cbn) return { kind: 'cbn', ...cbn }
  return last ? { kind: 'last', ...last } : null
}

/** Two bases are the same offer (the same rate for the same day from the same place). */
export const baseKey = (b: FxBase | null) =>
  b
    ? `${b.kind}:${b.source}:${b.date}:${new Decimal(b.rate).toFixed()}:${b.kind === 'cbn' ? b.label : ''}`
    : '-'

/** The fields as the base fills them: "1975.000000" → "1975". */
export function fxOf(base: FxBase | null, today: string, why = ''): Fx {
  return base
    ? { rate: new Decimal(base.rate).toFixed(), source: base.source, date: base.date, why }
    : { rate: '', source: '', date: today, why }
}

const RATE = /^\d{1,12}(\.\d{1,6})?$/

/** A typed rate that is a number above 0, or null. */
export function typedRate(fx: Pick<Fx, 'rate'>): string | null {
  const rate = fx.rate.trim()
  if (!RATE.test(rate)) return null
  return new Decimal(rate).gt(0) ? rate : null
}

/** The fields still say what was offered: a new day's offer may replace them. */
export function untouched(fx: Fx, base: FxBase | null): boolean {
  if (!base) return fx.rate.trim() === '' && fx.source === ''
  const rate = typedRate(fx)
  return (
    rate !== null &&
    new Decimal(rate).eq(base.rate) &&
    fx.source === base.source &&
    fx.date === base.date
  )
}

/** The rate typed is not the one offered (the **Edited** badge). */
export function isEdited(fx: Fx, base: FxBase | null): boolean {
  if (!base) return false
  const rate = typedRate(fx)
  return rate === null || !new Decimal(rate).eq(base.rate)
}

/** "2.1" when a CBN rate was offered and a different rate is typed; otherwise null. */
export function differsFromCbn(fx: Fx, base: FxBase | null): string | null {
  if (base?.kind !== 'cbn') return null
  const rate = typedRate(fx)
  if (rate === null || new Decimal(rate).eq(base.rate)) return null
  return rateDifferencePercent(rate, base.rate)
}
