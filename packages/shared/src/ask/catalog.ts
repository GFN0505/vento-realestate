// Ask (docs/specs/ask-vento.md, decisions 0069 and 0070): the fixed lists and copy the API and the
// web share. No zod here, so the panel's first-load entry can import it.

/** Questions in one conversation; the next one gets `conversation_full`. */
export const ASK_MAX_QUESTIONS = 10
/** Characters in one question. */
export const ASK_QUESTION_MAX = 500
/** Asks a person may send a minute (TOO_MANY_REQUESTS past it). */
export const ASK_PER_MINUTE = 12

/**
 * What the person is looking at, sent as a pointer the server re-reads (never trusted as data).
 * `other` is any page Ask has nothing to say about.
 */
export const ASK_PAGE_KEYS = [
  'home',
  'finance',
  'buyers_who_owe',
  'receipts',
  'sales',
  'units',
  'subscriptions',
  'subscription',
  'overdue',
  'applications',
  'projects',
  'project',
  'land',
  'parcel',
  'approvals',
  // Ask brick 2: a unit's page, so the panel knows which unit it was opened on.
  'unit',
  'other',
] as const
export type AskPageKey = (typeof ASK_PAGE_KEYS)[number]

/** What the model answered with; stored as the question's `kind`. */
export const ASK_ANSWER_KINDS = [
  'answered',
  'cannot_change',
  'unclear',
  'not_available',
  'no_help',
] as const
export type AskAnswerKind = (typeof ASK_ANSWER_KINDS)[number]

/** Replies the server gives without the model; never stored as a kind. */
export const ASK_REPLY_ONLY_KINDS = ['limit_reached', 'conversation_full', 'unavailable'] as const
export const ASK_REPLY_KINDS = [...ASK_ANSWER_KINDS, ...ASK_REPLY_ONLY_KINDS] as const
export type AskReplyKind = (typeof ASK_REPLY_KINDS)[number]

/** A question's outcome: answered and refused count against the daily limit; failed doesn't. */
export const ASK_OUTCOMES = ['answered', 'refused', 'failed'] as const
export type AskOutcome = (typeof ASK_OUTCOMES)[number]

/** Why a question failed (stored; never shown beyond the try-again copy). */
export const ASK_FAILURES = [
  'timeout',
  'rate_limited',
  'api_error',
  'refusal',
  'invalid_output',
  'no_model',
] as const
export type AskFailure = (typeof ASK_FAILURES)[number]

/** Answered and unclear are answers; the rest are refusals (they still count). */
export function outcomeOfKind(kind: AskAnswerKind): Exclude<AskOutcome, 'failed'> {
  return kind === 'answered' || kind === 'unclear' ? 'answered' : 'refused'
}

/** The spec's fixed copy (UI copy section). */
export const ASK_COPY = {
  placeholder: 'Ask about your business',
  empty:
    'Ask about sales, collections, projects, land or finance. I only read; I never change anything.',
  working: 'Working it out…',
  footer: 'Ask can be wrong. Check the page before you act.',
  offline: "You're offline. Ask needs a connection.",
  conversationFull: 'Start a new conversation to keep asking.',
  unavailable: "Ask isn't answering right now. Try again shortly.",
  noHelp: "Vento Real Estate's help doesn't cover that yet, so I won't guess the steps.",
} as const

/** "Your organization has used today's 40 questions. Ask again tomorrow." */
export function askLimitReachedCopy(limit: number): string {
  return `Your organization has used today's ${limit} questions. Ask again tomorrow.`
}
