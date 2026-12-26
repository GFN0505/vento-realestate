import type { LineAccount } from '../../lines/line-accounts'
import type { JournalLine } from './journal-values'
import type { JournalForm } from './use-journal-form'

/** What every line needs to know about the journal it's on. */
export type LineContext = {
  entityId: string
  entryOn: string
  /** The picker's accounts; undefined while they load. */
  accounts: readonly LineAccount[] | undefined
  /** A listed account, or a saved line's own (archived since, or not offered to this person). */
  accountOf: (id: string) => LineAccount | undefined
  /** "1240 Prepayments", for the picker's trigger and the removed line's Undo. */
  labelOf: (id: string) => string | undefined
  /** Under Account on phones: what the list leaves out. */
  accountHint: string
  /** No company picked yet (All companies): the accounts wait for one. */
  noCompany: boolean
  /** The accounts couldn't be read: the picker says so instead of "No account matches." */
  accountsFailed: boolean
}

export type LineProps = {
  line: JournalLine
  /** 1-based, as the server counts. */
  position: number
  problems: Record<string, string>
  ctx: LineContext
  form: Pick<JournalForm, 'setLine' | 'pickAccount' | 'removeLine'>
  canRemove: boolean
}
