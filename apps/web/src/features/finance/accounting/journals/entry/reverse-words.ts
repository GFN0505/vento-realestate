/* Reverse journal's words (Finance slice 5 plan §7). The refusals are the server's own. */

export const REVERSE_COPY = {
  menuLabel: 'Journal actions',
  reverse: 'Reverse journal',
  lead: 'Posts the same lines the other way round, dated the day you pick. Someone else approves it.',
  date: 'Date',
  dateHint: "On or after the journal's date, and not after today.",
  reason: 'Reason',
  reasonPlaceholder: "Why it's being reversed",
  send: 'Send for approval',
  waiting: 'Reversal',
  waitingFallback: 'Reversal waiting for approval',
  /** A lost answer whose retry found our own request waiting. */
  sent: 'Reversal sent for approval',
  seeRequest: 'See the request',
  waitingDetail: "nothing posts until it's approved",
} as const

/** "Reverse JE-0231?" */
export const reverseTitle = (number: string): string => `Reverse ${number}?`
