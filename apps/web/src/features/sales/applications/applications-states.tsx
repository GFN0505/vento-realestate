import { EmptyState } from '@vento/ui/components/empty-state'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { FileUserIcon, SearchXIcon, SendIcon } from 'lucide-react'
import { APPLICATIONS_COPY } from './applications-words'
import { preloadSendSheet } from './send-sheet-lazy'

export function SendFormButton({
  onClick,
  variant = 'default',
  className,
}: {
  onClick: () => void
  variant?: 'default' | 'outline'
  className?: string
}) {
  return (
    <Button
      variant={variant}
      onClick={onClick}
      onPointerEnter={preloadSendSheet}
      onFocus={preloadSendSheet}
      className={cn('max-md:h-11', className)}
    >
      <SendIcon aria-hidden />
      {APPLICATIONS_COPY.send}
    </Button>
  )
}

/** No rows: the filters matched nothing, or no form has been sent yet. */
export function ApplicationsEmpty({
  filtered,
  onClear,
  onSend,
}: {
  filtered: boolean
  onClear: () => void
  onSend: (() => void) | null
}) {
  if (filtered) {
    return (
      <EmptyState
        icon={SearchXIcon}
        action={
          <Button variant="outline" onClick={onClear} className="max-md:h-11">
            {APPLICATIONS_COPY.clearFilters}
          </Button>
        }
      >
        {APPLICATIONS_COPY.filteredEmpty}
      </EmptyState>
    )
  }
  return (
    // The header (or the phone's bar) has the primary Send: one primary button on the screen.
    <EmptyState
      icon={FileUserIcon}
      action={onSend && <SendFormButton variant="outline" onClick={onSend} />}
    >
      {APPLICATIONS_COPY.empty}
    </EmptyState>
  )
}
