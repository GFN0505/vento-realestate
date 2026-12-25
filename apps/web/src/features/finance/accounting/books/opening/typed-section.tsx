import type { OpeningLine, OpeningRound } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { Button } from '@vento/ui/ui/button'
import { FileSpreadsheetIcon, PlusIcon, ScaleIcon } from 'lucide-react'
import { linesText, OPENING_COPY } from '../opening-words'
import { preloadTbImport } from './import/tb-import-lazy'
import { TypedLines } from './typed-lines'
import type { useLineRemoval } from './use-line-removal'

type Props = {
  r: OpeningRound
  editable: boolean
  phone: boolean
  removal: ReturnType<typeof useLineRemoval>
  onAdd: () => void
  onImport: () => void
  onEdit: (l: OpeningLine) => void
}

/** From your old books (plan §8): the typed lines with **Import trial balance** and **Add line**. */
export function TypedSection({ r, editable, phone, removal, onAdd, onImport, onEdit }: Props) {
  // Without a saved start nothing can be typed: the notice above links to Books settings.
  const noStart = r.startOn === null
  const tools = editable && (
    <div className="flex flex-wrap gap-2 max-sm:w-full">
      <Button
        variant="outline"
        onClick={onImport}
        onPointerEnter={preloadTbImport}
        onFocus={preloadTbImport}
        disabled={noStart}
        aria-describedby={noStart ? 'opening-no-start' : undefined}
        className="max-md:h-11 max-sm:flex-1"
      >
        <FileSpreadsheetIcon aria-hidden />
        {OPENING_COPY.importTb}
      </Button>
      <Button
        variant="outline"
        onClick={onAdd}
        disabled={noStart}
        aria-describedby={noStart ? 'opening-no-start' : undefined}
        className="max-md:h-11 max-sm:flex-1"
      >
        <PlusIcon aria-hidden />
        {OPENING_COPY.addLine}
      </Button>
    </div>
  )
  const title = r.round === 1 ? OPENING_COPY.typedTitle : 'Adjustment lines'
  return (
    <section
      aria-labelledby="typed-title"
      className="overflow-hidden rounded-[12px] border bg-card"
    >
      <div className="flex flex-wrap items-center gap-3 border-b bg-muted/40 px-4 py-3 sm:px-5">
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <h2 id="typed-title" className="font-heading font-semibold text-[14px]">
            {title}
          </h2>
          {r.typed.length > 0 && (
            <span className="text-muted-foreground text-xs tabular-nums">
              {linesText(r.typed.length)}
            </span>
          )}
        </div>
        {r.typed.length > 0 && tools}
      </div>
      {r.typed.length === 0 ? (
        <EmptyState icon={ScaleIcon} action={tools || undefined}>
          {editable
            ? r.round === 1
              ? OPENING_COPY.notStarted
              : 'Add the lines that correct the opening balances. They post on the start date.'
            : r.round === 1
              ? 'No lines from the old books.'
              : 'No adjustment lines.'}
        </EmptyState>
      ) : (
        <TypedLines
          caption={r.round === 1 ? 'Balances from your old books' : 'Adjustment lines'}
          entityId={r.entityId}
          lines={r.typed}
          editable={editable}
          busy={removal.busy}
          onEdit={onEdit}
          onRemove={(l) => void removal.remove(l)}
          phone={phone}
        />
      )}
    </section>
  )
}
