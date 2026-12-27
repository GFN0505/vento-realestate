import {
  type CameBackKind,
  dueDateText,
  ENTRY_BALANCED,
  type JournalDraft,
  moneyText,
  notBalancedMessage,
} from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'

/*
 * The Manual journal sheet's words (Finance slice 5 plan §7, spec UI copy). Sentences the server
 * shares live in `packages/shared/src/ledger/words.ts`. "Company", never "entity".
 */

export const JOURNAL_COPY = {
  newTitle: 'New journal',
  loadingTitle: 'Journal draft',
  waitingTitle: 'Waiting for approval',
  discardedTitle: 'Discarded draft',
  numbered: 'Numbered when it posts',
  company: 'Company',
  pickCompany: 'Pick the company',
  date: 'Date',
  description: 'Description',
  lines: 'Lines',
  addLine: 'Add line',
  removeLine: 'Remove line',
  details: 'Details',
  memo: 'Memo (optional)',
  memoPlaceholder: 'e.g. Site insurance, Jan–Jun 2027',
  otherCompany: 'Company on the other side',
  saveDraft: 'Save draft',
  sendForApproval: 'Send for approval',
  discardDraft: 'Discard draft',
  moreActions: 'More actions',
  saved: 'Draft saved',
  discarded: 'Draft discarded',
  discardTitle: 'Discard this draft?',
  discardBody: "It stays in the audit log but can't be sent.",
  reload: 'Reload',
  tryAgain: 'Try again',
  loadError: "This journal couldn't load. Check your connection and try again.",
  notFound: "This journal isn't in your companies' books.",
  accountHint: "Accounts Vento Real Estate posts itself aren't listed.",
  accountHintControl: 'Accounts Vento Real Estate posts itself need a reason.',
  pickCompanyFirst: 'Pick the company first',
  rateLegend: 'Exchange rate',
  close: 'Close',
  readOnly: 'You can see this draft. Changing it needs Accounting create.',
  undo: 'Undo',
  emptyBlock: 'Add an account and amount on two lines.',
  noCreate: 'Starting a journal needs Accounting create.',
  accountsError: "The accounts couldn't load.",
  offline: "You're offline. Save when you're back online.",
  changeCompanyTitle: 'Change the company?',
  changeCompanyBody: 'The accounts, projects and companies picked on the lines are cleared.',
  changeCompany: 'Change company',
} as const

/** "Line 3 needs an amount": a line with something typed that can't be sent yet. */
export function incompleteLineText(position: number, what: 'account' | 'amount' | 'rate'): string {
  const words = { account: 'an account', amount: 'an amount', rate: 'its exchange rate' }
  return `${lineName(position)} needs ${words[what]}.`
}

/** "Line 2", the name every field of a line starts with. */
export const lineName = (position: number): string => `Line ${position}`

/** "Journal draft · drafted by Tunde Ola". */
export const draftTitle = (createdBy: string): string => `Journal draft · drafted by ${createdBy}`

/** The sheet's title for the draft as it stands. */
export function sheetTitle(draft: JournalDraft | undefined): string {
  if (!draft) return JOURNAL_COPY.newTitle
  if (draft.status === 'sent') return JOURNAL_COPY.waitingTitle
  if (draft.status === 'discarded') return JOURNAL_COPY.discardedTitle
  return draftTitle(draft.createdBy)
}

/** "Debits ₦1,250,000.00 · Credits ₦1,250,000.00". */
export const totalsText = (debits: string, credits: string): string =>
  `Debits ${moneyText(debits, 'NGN')} · Credits ${moneyText(credits, 'NGN')}`

/** What a screen reader hears once typing pauses: the totals and whether they balance. */
export function balanceAnnouncement(debits: string, credits: string, difference: string): string {
  // Nothing typed isn't "balanced": only the totals are said.
  if (difference === '0.00' && debits === '0.00') return `${totalsText(debits, credits)}.`
  const state =
    difference === '0.00' ? ENTRY_BALANCED : notBalancedMessage(moneyText(difference, 'NGN'))
  return `${totalsText(debits, credits)}. ${state}`
}

/** "1240 Prepayments removed." beside its Undo. */
export const removedText = (label: string | null, position: number): string =>
  `${label ?? lineName(position)} removed.`

/** The draft list's badge per way a request ended. */
const CAME_BACK_BADGE: Record<CameBackKind, string> = {
  rejected: 'Sent back',
  expired: 'Expired',
  stale: 'Out of date',
  cancelled: 'Cancelled',
}

/** The list's one line under a draft: "Sent back by Aisha Bello: Use 1250 Advances instead." */
function cameBackLine(c: NonNullable<JournalDraft['cameBack']>): string {
  const by = c.by ? ` by ${c.by}` : ''
  const lines: Record<CameBackKind, () => string> = {
    rejected: () => (c.note ? `Sent back${by}: ${c.note}` : `Sent back${by}`),
    expired: () => 'Expired before anyone approved it',
    stale: () => (c.note ? `Out of date: ${c.note}` : 'Out of date: send it again'),
    cancelled: () => `Request cancelled${by}`,
  }
  return lines[c.kind]()
}

/**
 * Why the draft is back with the maker, in one place for the sheet and the list. The sheet:
 * "Aisha Bello sent this back: “Use 1250 Advances instead.” Change it and send again." /
 * "This request expired. Send it again." / execute's words. The list: its badge and one line.
 */
export function cameBackText(c: NonNullable<JournalDraft['cameBack']>): {
  title: string
  detail: string | null
  badge: string
  line: string
} {
  const kinds: Record<CameBackKind, () => { title: string; detail: string | null }> = {
    rejected: () => ({
      title: c.note
        ? `${c.by ?? 'The approver'} sent this back: “${c.note}”`
        : `${c.by ?? 'The approver'} sent this back.`,
      detail: 'Change it and send again.',
    }),
    expired: () => ({ title: 'This request expired. Send it again.', detail: c.note }),
    cancelled: () => ({
      title: 'The request was cancelled. Send it again when it’s ready.',
      detail: null,
    }),
    stale: () => ({
      title: c.note ?? 'Something about this journal changed after it was sent.',
      detail: 'Check it and send again.',
    }),
  }
  return { ...kinds[c.kind](), badge: CAME_BACK_BADGE[c.kind], line: cameBackLine(c) }
}

/** "Sent by Tunde Ola on 24 Dec 2026". */
export const sentByText = (by: string, at: string): string => `Sent by ${by} on ${formatDate(at)}`

/** "12 Dec 2026" for a journal's date. */
export const journalDateText = (iso: string): string => dueDateText(iso)
