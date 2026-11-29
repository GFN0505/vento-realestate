import type { ParcelDetail } from '@vento/shared'
import { GavelIcon, PlusIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ENCUMBRANCE_COPY } from '../encumbrance-words'
import type { VaultHandlers } from './document-actions'
import { type CardActions, EncumbranceCard } from './encumbrance-card'

type Props = {
  parcel: ParcelDetail
  handlers: VaultHandlers
  actions: CardActions
  /** Add encumbrance; null when the viewer can't record one. */
  onAdd: (() => void) | null
  /** Below the cards too (narrow screens, where the card has no header button). */
  addBelow: boolean
}

/**
 * The Encumbrances tab (board ParcelDetail): active ones first, most serious first, then the
 * cleared ones (the server's order). Empty: what it's for, and **Add encumbrance**.
 */
export function EncumbrancesTab({ parcel, handlers, actions, onAdd, addBelow }: Props) {
  const list = parcel.encumbrances
  const active = list.filter((e) => e.status === 'active')
  const cleared = list.filter((e) => e.status === 'cleared')

  if (list.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
        <span className="flex size-11 items-center justify-center rounded-xl bg-muted text-muted-foreground">
          <GavelIcon aria-hidden className="size-5" strokeWidth={1.7} />
        </span>
        <p className="max-w-sm text-pretty text-[13.5px] text-muted-foreground leading-relaxed">
          {ENCUMBRANCE_COPY.empty} A court order, caveat, lien or family dispute blocks new sales
          until it's cleared.
        </p>
        {onAdd && (
          <Button onClick={onAdd} onPointerEnter={actions.onIntent} className="max-md:h-11">
            <PlusIcon aria-hidden />
            {ENCUMBRANCE_COPY.add}
          </Button>
        )}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4 p-4 sm:p-5">
      {active.length === 0 && (
        <p className="text-[13px] text-muted-foreground">{ENCUMBRANCE_COPY.noneActive}</p>
      )}
      {active.length > 0 && (
        <ul aria-label="Active encumbrances" className="flex flex-col gap-3">
          {active.map((enc) => (
            <EncumbranceCard key={enc.id} enc={enc} handlers={handlers} actions={actions} />
          ))}
        </ul>
      )}
      {cleared.length > 0 && (
        <section aria-labelledby="cleared-encumbrances" className="flex flex-col gap-2.5">
          <h3
            id="cleared-encumbrances"
            className="font-semibold text-[11px] text-muted-foreground uppercase tracking-wide"
          >
            Cleared
          </h3>
          <ul className="flex flex-col gap-3">
            {cleared.map((enc) => (
              <EncumbranceCard key={enc.id} enc={enc} handlers={handlers} actions={actions} />
            ))}
          </ul>
        </section>
      )}
      {onAdd && addBelow && (
        <Button
          variant="outline"
          onClick={onAdd}
          onPointerEnter={actions.onIntent}
          className="h-11 self-start"
        >
          <PlusIcon aria-hidden />
          {ENCUMBRANCE_COPY.add}
        </Button>
      )}
    </div>
  )
}
