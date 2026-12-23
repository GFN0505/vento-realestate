import { APPROVAL_COPY, RESCHEDULE_WORDS } from '@vento/shared'

/*
 * The reschedule sheet's words (Sales slice 8 plan §6). The spec's sentences come from the shared
 * `RESCHEDULE_WORDS`, so the sheet and the server's refusals agree; these are the sheet's own
 * labels, states and placeholders. Staff words: nothing here reaches the buyer.
 */

export const W = RESCHEDULE_WORDS

export const SHEET_COPY = {
  loadError: "The schedule couldn't load. Check your connection and try again.",
  /** **Ask again** on a request that can't fill the sheet: it opens on the usual values. */
  againGone: "That request can't be used. Starting afresh.",
  tryAgain: 'Try again',
  summary: 'Old → new',
  stays: 'What stays and moves',
  required: '(required)',
  /**
   * Owner decision L4 (23 Dec 2026): everyone who can view the sale reads the note (history,
   * the approval and Activity), so the hint says so and asks for no personal details.
   */
  whyHint: RESCHEDULE_WORDS.fields.whyHelp,
  whyPlaceholder: 'e.g. Salary delayed until February; can pay ₦2.5m a month from then',
  offline: APPROVAL_COPY.sendOffline,
  hideCurrent: 'Hide the current schedule',
  nowCaption: 'Current schedule',
  newCaption: 'New schedule',
  noRows: 'The new rows show here once the months and date are set.',
} as const

/** "Needs approval by Finance. The current schedule stays until then." from the rule's chain. */
export const routingLine = (chain: string) => `${chain} The current schedule stays until then.`
