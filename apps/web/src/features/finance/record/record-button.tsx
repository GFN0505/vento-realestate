import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { PlusIcon } from 'lucide-react'
import { preloadRecordReceipt } from './record-receipt-lazy'

/** **Record receipt**: the sheet's chunk starts on the way to the button. */
export function RecordButton({ onClick, className }: { onClick: () => void; className?: string }) {
  return (
    <Button
      onClick={onClick}
      onPointerEnter={preloadRecordReceipt}
      onFocus={preloadRecordReceipt}
      className={cn('max-md:h-11', className)}
    >
      <PlusIcon aria-hidden />
      Record receipt
    </Button>
  )
}
