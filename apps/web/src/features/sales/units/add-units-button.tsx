import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { PlusIcon } from 'lucide-react'
import { preloadAddUnits } from '../bulk/add-units-lazy'
import { UNITS_COPY } from './unit-words'

/** **Add units**: the header's on larger screens, the sticky bar's on phones. */
export function AddUnitsButton({
  onClick,
  className,
}: {
  onClick: () => void
  className?: string
}) {
  return (
    <Button
      onClick={onClick}
      onPointerEnter={preloadAddUnits}
      onFocus={preloadAddUnits}
      className={cn('max-md:h-11', className)}
    >
      <PlusIcon aria-hidden />
      {UNITS_COPY.add}
    </Button>
  )
}
