import { MAX_JOURNAL_LINES } from '@vento/shared'
import { Button } from '@vento/ui/ui/button'
import { PlusIcon, Undo2Icon } from 'lucide-react'
import { Fragment, type KeyboardEvent, useEffect, useRef } from 'react'
import { lineFieldId } from '../../lines/line-fields'
import { FixedJournalLine } from './fixed-line'
import { JournalLineCard } from './journal-line-card'
import { JournalRow, ROW_GRID } from './journal-row'
import { lineFormId } from './journal-values'
import { JOURNAL_COPY, removedText } from './journal-words'
import type { LineContext } from './line-props'
import type { JournalForm } from './use-journal-form'

/** Enter in these goes to the next line (adding one after the last). */
const NEXT_LINE_NAMES = new Set(['amount', 'debit', 'credit', 'memo'])

/** The account picker of a line, once it has rendered. */
export function focusAccount(key: string) {
  requestAnimationFrame(() =>
    document.getElementById(lineFieldId('accountId', lineFormId(key)))?.focus(),
  )
}

/**
 * The journal's lines (plan §7): an inline table on computers, a card each below. Enter in an
 * amount moves to the next line's account, adding one after the last; a removed line leaves
 * **Undo** in its place until the next removal or save.
 */
export function JournalLines({
  form,
  ctx,
  wide,
}: {
  form: JournalForm
  ctx: LineContext
  /** lg and up: the table. */
  wide: boolean
}) {
  const { lines } = form.values
  const add = (after?: string) => {
    const key = form.addLine(after)
    if (key) focusAccount(key)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLInputElement
    if (e.key !== 'Enter' || !NEXT_LINE_NAMES.has(target.name)) return
    const index = lines.findIndex((l) => target.id.startsWith(`${lineFormId(l.key)}-`))
    if (index === -1) return
    e.preventDefault()
    const next = lines[index + 1]
    if (next) focusAccount(next.key)
    else add()
  }
  const removed = form.removed
  const undo = () => {
    if (!removed) return
    form.undoRemove()
    focusAccount(removed.line.key)
  }
  const Line = wide ? JournalRow : JournalLineCard
  return (
    <section aria-label={JOURNAL_COPY.lines} className="flex flex-col gap-2">
      {wide && (
        <div
          aria-hidden
          className={`${ROW_GRID} border-b pb-2 font-semibold text-muted-foreground text-xs uppercase tracking-[0.04em]`}
        >
          <span className="text-right">#</span>
          <span>Account</span>
          <span className="text-right">Debit</span>
          <span className="text-right">Credit</span>
        </div>
      )}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Enter is caught from the amounts inside */}
      <div
        onKeyDown={onKeyDown}
        className={wide ? 'flex flex-col divide-y' : 'flex flex-col gap-3'}
      >
        {lines.map((line, i) => (
          <Fragment key={line.key}>
            {removed && removed.index === i && (
              <RemovedLine key={removed.id} removed={removed} position={i + 1} onUndo={undo} />
            )}
            {line.fixed ? (
              <FixedJournalLine line={line} fixed={line.fixed} position={i + 1} wide={wide} />
            ) : (
              <Line
                line={line}
                position={i + 1}
                problems={form.problems.lines[line.key] ?? {}}
                ctx={ctx}
                form={form}
                canRemove={lines.filter((l) => !l.fixed).length > 1}
              />
            )}
          </Fragment>
        ))}
        {removed && removed.index >= lines.length && (
          // Keyed per removal: a second removal in the same place mounts it again, with focus.
          <RemovedLine
            key={removed.id}
            removed={removed}
            position={lines.length + 1}
            onUndo={undo}
          />
        )}
      </div>
      <Button
        type="button"
        variant="ghost"
        onClick={() => add()}
        disabled={lines.length >= MAX_JOURNAL_LINES}
        className="w-fit text-link max-md:h-11"
      >
        <PlusIcon aria-hidden />
        {JOURNAL_COPY.addLine}
      </Button>
    </section>
  )
}

function RemovedLine({
  removed,
  position,
  onUndo,
}: {
  removed: NonNullable<JournalForm['removed']>
  position: number
  onUndo: () => void
}) {
  // The ⋯ that removed it went with its line: focus lands on Undo instead of the page.
  const undo = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const id = requestAnimationFrame(() => undo.current?.focus())
    return () => cancelAnimationFrame(id)
  }, [])
  return (
    <div className="flex min-h-11 items-center justify-between gap-3 rounded-[10px] border border-dashed px-3.5 py-1 text-muted-foreground text-sm">
      <span role="status">{removedText(removed.label, position)}</span>
      <Button
        ref={undo}
        type="button"
        variant="ghost"
        size="sm"
        onClick={onUndo}
        className="text-link max-md:h-11"
      >
        <Undo2Icon aria-hidden />
        {JOURNAL_COPY.undo}
      </Button>
    </div>
  )
}
