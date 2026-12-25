import { ASK_MAX_QUESTIONS, type ConversationInput, type ConversationOutput } from '@vento/shared'
import type { ServiceContext } from '@/access/context'
import { examplesFor } from './examples'
import { turnOf } from './reply'
import { historyOf, latestConversation } from './store'

/**
 * The panel on opening: the member's own conversation (the latest when none is named) with its
 * turns rebuilt from storage, and the examples for the empty state. Another member's or
 * organization's conversation is NOT_FOUND.
 */
export async function getConversation(
  ctx: ServiceContext,
  input: ConversationInput,
): Promise<ConversationOutput> {
  const examples = await examplesFor(ctx, input.page)
  const id = input.conversationId ?? (await latestConversation(ctx))?.id
  if (!id) return { conversation: null, examples }
  const stored = await historyOf(ctx, id)
  // Failed questions freed their slot: only the rest fill the conversation.
  const held = stored.filter((t) => t.position !== null).length
  const turns = stored.map((t) => turnOf(ctx, t))
  return { conversation: { id, turns, full: held >= ASK_MAX_QUESTIONS }, examples }
}
