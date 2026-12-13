import { FileTextIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { preloadPriceSheet } from '../price-sheet/price-sheet-lazy'
import { UNITS_COPY } from './unit-words'

/** **Price sheet** in the Units header: labelled at every width, on one line. */
export function PriceSheetButton({ onClick }: { onClick: () => void }) {
  return (
    <Button
      variant="outline"
      onClick={onClick}
      onPointerEnter={preloadPriceSheet}
      onFocus={preloadPriceSheet}
      className="shrink-0 whitespace-nowrap max-md:h-11"
    >
      <FileTextIcon aria-hidden />
      {UNITS_COPY.priceSheet}
    </Button>
  )
}
