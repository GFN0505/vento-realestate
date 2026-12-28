import { useRouter } from '@tanstack/react-router'
import { CommandItem } from '@vento/ui/ui/command'
import { ArrowLeftRightIcon, CirclePlusIcon } from 'lucide-react'
import { useOverlayHistory } from '@/lib/overlay-history'

const FX = '/finance/accounting/fx-rates'

/**
 * **Go to FX rates** and **Add FX rate** (Finance slice 7 plan §7), inside Finance's group, for
 * whoever opens Accounting; Add for Accounting create. Already on FX rates, Add opens over the
 * list as it is, like the page's own button, so Back closes it.
 */
export function FxCommands({ close, canAdd }: { close: () => void; canAdd: boolean }) {
  const router = useRouter()
  const overlay = useOverlayHistory()
  const go = (sheet?: 'add') => () => {
    close()
    const here = router.state.location.pathname.replace(/\/$/, '') === FX
    const opening = router.navigate({
      to: FX,
      search: (prev: Record<string, unknown>) => ({
        ...(here && sheet ? prev : {}),
        entity: (prev as { entity?: string }).entity,
        ...(sheet && { sheet }),
      }),
    })
    if (here && sheet) overlay.opened(opening)
  }
  return (
    <>
      <CommandItem
        value="finance:fx-rates"
        keywords={['Go to FX rates', 'exchange rates cbn dollar pound euro naira revaluation']}
        onSelect={go()}
      >
        <ArrowLeftRightIcon aria-hidden />
        Go to FX rates
      </CommandItem>
      {canAdd && (
        <CommandItem
          value="finance:add-fx-rate"
          keywords={['Add FX rate', 'new exchange rate cbn official bank dollar pound euro']}
          onSelect={go('add')}
        >
          <CirclePlusIcon aria-hidden />
          Add FX rate
        </CommandItem>
      )}
    </>
  )
}
