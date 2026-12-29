import {
  differsFromCbnText,
  dueDateText,
  FX_RATE_SOURCE_LABELS,
  RATE_EDITED_BADGE,
} from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { groupedRate } from './aml-preview'
import { differsFromCbn, type Fx, type FxBase, isEdited } from './fx-base'

export const SYMBOLS = { NGN: '₦', USD: '$', GBP: '£', EUR: '€' } as const

const link =
  'inline-flex min-h-11 items-center rounded-sm px-2 font-semibold text-link outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8'

/**
 * The offered rate in one line: "₦1,975/£ · CBN · Thu 31 Dec 2026 · Edit", or as before with a
 * carried-over rate, "₦1,960/£ · CBN · 13 Dec 2026 · Last rate used, 7 Dec · Edit".
 */
export function FxLine({
  base,
  fx,
  symbol,
  onEdit,
}: {
  base: FxBase
  fx: Fx
  symbol: string
  onEdit: () => void
}) {
  const source = fx.source ? FX_RATE_SOURCE_LABELS[fx.source] : 'No source'
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[10px] border px-3.5 py-2.5 text-[13px]">
      <span className="font-semibold tabular-nums">
        ₦{groupedRate(fx.rate)}/{symbol}
      </span>
      {base.kind === 'cbn' ? (
        <span className="text-muted-foreground tabular-nums">{base.label}</span>
      ) : (
        <>
          <span className="text-muted-foreground tabular-nums">
            {source} · {dueDateText(fx.date)}
          </span>
          <span className="text-muted-foreground text-xs">
            Last rate used, {dueDateText(base.date).replace(/ \d{4}$/, '')}
          </span>
        </>
      )}
      <button
        type="button"
        onClick={onEdit}
        aria-label="Edit the exchange rate"
        className={`ml-auto ${link}`}
      >
        Edit
      </button>
    </div>
  )
}

/**
 * Once the typed rate isn't the one offered: **Edited**, and "differs from CBN by 2.1%" when the
 * CBN rate was offered (muted: it informs, it never stops the receipt), with **Use CBN rate**.
 */
export function FxEdited({
  base,
  fx,
  onReset,
}: {
  base: FxBase | null
  fx: Fx
  onReset: (() => void) | null
}) {
  const edited = isEdited(fx, base)
  const percent = differsFromCbn(fx, base)
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs empty:hidden">
      {edited && <StatusBadge tone="amber">{RATE_EDITED_BADGE}</StatusBadge>}
      {percent && (
        <span className="text-muted-foreground tabular-nums">{differsFromCbnText(percent)}</span>
      )}
      {edited && onReset && base?.kind === 'cbn' && (
        <button type="button" onClick={onReset} className={`ml-auto ${link} text-xs`}>
          Use CBN rate
        </button>
      )}
    </div>
  )
}
