import { isoDate } from '@vento/shared'
import { z } from 'zod'

// `finance.journal.post`'s names and payload (Finance slice 5 plan §5 "The plug-in"), apart from
// the plug-in so the reads (entry detail) and both kinds' services can name them without importing
// each other. One action for posting a manual journal and for reversing one, told apart by `kind`.

export const JOURNAL_ACTION = 'finance.journal.post' as const
/** A post waits on its draft: one pending request per draft. */
export const DRAFT_TARGET = 'journal_draft'
/** A reversal waits on the entry it reverses: one pending request per entry. */
export const ENTRY_TARGET = 'journal_entry'

export const postPayload = z.strictObject({
  kind: z.literal('post'),
  draftId: z.uuid(),
  version: z.number().int(),
})
export type PostPayload = z.infer<typeof postPayload>

export const reversePayload = z.strictObject({
  kind: z.literal('reverse'),
  entryId: z.uuid(),
  /** The reversal's date, picked by the maker (owner Q3). */
  on: isoDate,
  reason: z.string().trim().min(3).max(500),
})
export type ReversePayload = z.infer<typeof reversePayload>

export const journalPayload = z.discriminatedUnion('kind', [postPayload, reversePayload])
export type JournalPayload = z.infer<typeof journalPayload>
