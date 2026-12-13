import { FileTextIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { preloadPriceSheet } from '../price-sheet/price-sheet-lazy'
import { UNITS_COPY } from './unit-words'

/** **Price sheet** in the Units header: words from md, the icon alone on phones (with its name). */
export function PriceSheetButton({ onClick }: { onClick: () => void }) {
  return (
    <Button
      variant="outline"
      onClick={onClick}
      onPointerEnter={preloadPriceSheet}
      onFocus={preloadPriceSheet}
      className="max-md:size-11 max-md:px-0"
    >
      <FileTextIcon aria-hidden />
      <span className="max-md:sr-only">{UNITS_COPY.priceSheet}</span>
    </Button>
  )
}
