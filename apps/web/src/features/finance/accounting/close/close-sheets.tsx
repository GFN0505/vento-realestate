import type { CloseChecklist, CompanyLock } from '@vento/shared'
import { useState } from 'react'
import type { CloseSheet } from './close-search'
import { LockSheet } from './lock-sheet'
import { ReopenSheet } from './reopen-sheet'

export type CloseSheetsProps = {
  c: CompanyLock
  checklist: CloseChecklist | undefined
  sheet: CloseSheet | undefined
  onClose: () => void
}

/** Lock and Reopen, in their own chunk; each opens from the address. */
export function CloseSheets({ c, checklist, sheet, onClose }: CloseSheetsProps) {
  // The last list read stays while the next month's loads: a lock someone else made moves the
  // page on, and an open Lock sheet must stay put to say so rather than unmount.
  const [last, setLast] = useState(checklist)
  if (checklist && checklist !== last) setLast(checklist)
  const list = checklist ?? last
  return (
    <>
      {list && <LockSheet c={c} checklist={list} open={sheet === 'lock'} onClose={onClose} />}
      <ReopenSheet c={c} open={sheet === 'reopen'} onClose={onClose} />
    </>
  )
}
