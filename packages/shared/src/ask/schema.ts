import { z } from 'zod'
import { id } from '../common/schemas'
import { ASK_ANSWER_KINDS, ASK_PAGE_KEYS, ASK_QUESTION_MAX, ASK_REPLY_KINDS } from './catalog'
import { ASK_LINK_KEYS } from './links'

export const askPageKey = z.enum(ASK_PAGE_KEYS)
export const askAnswerKind = z.enum(ASK_ANSWER_KINDS)
export const askReplyKind = z.enum(ASK_REPLY_KINDS)
export const askLinkKey = z.enum(ASK_LINK_KEYS)

/**
 * What the person is looking at: a pointer only. The server re-reads the record and the
 * company or project, inside the person's own limits; an id they can't open is ignored.
 */
export const askPage = z.strictObject({
  key: askPageKey,
  recordId: id.optional(),
  entityId: id.optional(),
  projectId: id.optional(),
})
export type AskPage = z.infer<typeof askPage>

export const askInput = z.strictObject({
  question: z
    .string()
    .trim()
    .min(1, { message: 'Type a question' })
    .max(ASK_QUESTION_MAX, { message: `Keep your question to ${ASK_QUESTION_MAX} characters` }),
  /** Absent starts a new conversation. Another member's or organization's is NOT_FOUND. */
  conversationId: id.optional(),
  page: askPage,
})
export type AskInput = z.infer<typeof askInput>

/** The company and project a record link belongs to (ids, never shown). */
export const askLinkScope = z.strictObject({ entity: id.optional(), project: id.optional() })
export type AskLinkScope = z.infer<typeof askLinkScope>

/** A link the server built and checked; `href` is a path in the web app. */
export const askLink = z.object({ key: askLinkKey, label: z.string(), href: z.string() })
export type AskLink = z.infer<typeof askLink>

const suggestions = z.array(z.string()).max(3)

/** What the panel shows for one question. Limit, full and failure are replies too (one shape). */
export const askReply = z.object({
  kind: askReplyKind,
  answer: z.string(),
  /** "Based on 14 sales you have access to."; null when the answer has no count behind it. */
  basis: z.string().nullable(),
  suggestions,
  links: z.array(askLink).max(3),
})
export type AskReply = z.infer<typeof askReply>

/**
 * A link as stored with the answer: no href, so the server rebuilds it and re-checks access each
 * time the conversation is shown.
 */
export const askStoredLink = z.object({
  key: askLinkKey,
  label: z.string(),
  params: z.record(z.string(), z.string()).default({}),
  search: z.record(z.string(), z.string()).default({}),
  /**
   * Brick 2: the record's company and project when the link was built. Never put in the URL;
   * checked again against the member's limits each time the link is shown. Brick 1's stored
   * links have none (`{}`).
   */
  scope: askLinkScope.default({}),
})
export type AskStoredLink = z.infer<typeof askStoredLink>

/** The stored answer (`ask_questions.answer`): the reply minus hrefs, for history and the panel. */
export const askStoredReply = z.object({
  kind: askAnswerKind,
  answer: z.string(),
  basis: z.string().nullable(),
  suggestions,
  links: z.array(askStoredLink).max(3),
})
export type AskStoredReply = z.infer<typeof askStoredReply>

export const askTurn = z.object({
  /** null when the question wasn't stored (limit reached, conversation full). */
  id: id.nullable(),
  /** null when not stored, or failed (a failure frees its slot). */
  position: z.number().int().min(1).nullable(),
  askedAt: z.iso.datetime(),
  /** null once erased (after 90 days). */
  question: z.string().nullable(),
  /** null while the answer is being worked out, or once erased. */
  reply: askReply.nullable(),
})
export type AskTurn = z.infer<typeof askTurn>

export const askOutput = z.object({
  /** The conversation the question went into; null when a limit stopped a new one. */
  conversationId: id.nullable(),
  turn: askTurn,
  /** No room for another question: the panel offers New conversation. */
  full: z.boolean(),
})
export type AskOutput = z.infer<typeof askOutput>

export const conversationInput = z.strictObject({
  /** Absent: the member's latest conversation. */
  conversationId: id.optional(),
  /**
   * Brick 2: the page the panel is open on, so the first example can name its record. A pointer
   * only: the server re-reads it, and one the person can't open is ignored (never an error).
   */
  page: askPage.optional(),
})
export type ConversationInput = z.infer<typeof conversationInput>

export const conversationOutput = z.object({
  conversation: z
    // Failed turns are shown but don't use a slot, so there can be more than 10 turns.
    .object({ id, turns: z.array(askTurn), full: z.boolean() })
    .nullable(),
  /** Up to five example questions for the empty panel, fitting the role and modules. */
  examples: z.array(z.string()).max(5),
})
export type ConversationOutput = z.infer<typeof conversationOutput>
