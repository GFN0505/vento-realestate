import { type CloseChecklist, waitingJournalsText } from '@vento/shared'
import type { RefObject } from 'react'
import { WaitingList } from './close-notes'
import { LockFacts, OpenItems, ReasonField } from './lock-fields'

type Props = {
  id: string
  list: CloseChecklist
  openText: string
  changed: ReadonlySet<string> | null
  needsReason: boolean
  reason: string
  fieldError: string | null
  reasonRef: RefObject<HTMLTextAreaElement | null>
  onReason: (reason: string) => void
  onSubmit: () => void
}

/** The Lock sheet's form: what stops, the open items with their figures, waiting journals, why. */
export function LockBody({ id, list, openText, changed, needsReason, ...field }: Props) {
  const open = list.items.filter((i) => i.state !== 'done')
  return (
    <form
      id={`${id}-form`}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        field.onSubmit()
      }}
      className="flex flex-col gap-5 text-[13px]"
    >
      <LockFacts span={list.span} />
      {open.length > 0 && (
        <div className="flex flex-col gap-1.5" aria-live="polite">
          <p className="font-medium">{openText}</p>
          <OpenItems items={open} changed={changed} />
        </div>
      )}
      {list.waiting.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-muted-foreground">
            {waitingJournalsText(list.span, list.waiting.length + list.waitingMore)}
          </p>
          <WaitingList checklist={list} />
        </div>
      )}
      {needsReason && (
        <ReasonField
          id={`${id}-reason`}
          open={list.open}
          value={field.reason}
          error={field.fieldError}
          inputRef={field.reasonRef}
          onChange={field.onReason}
        />
      )}
    </form>
  )
}
