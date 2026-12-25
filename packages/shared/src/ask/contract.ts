import { forFeature } from '../common/errors'
import { askInput, askOutput, conversationInput, conversationOutput } from './schema'

// Ask (decision 0069): both procedures ride `ai.ask`, so the gate answers NOT_FOUND before any
// permission; then AI view. Limit reached, a full conversation and a model failure are replies
// (`turn.reply.kind`), not errors, so the panel renders one shape.
const ask = forFeature('ai.ask')

export const askContract = {
  /**
   * ai.view, 12 a minute per person (TOO_MANY_REQUESTS). Another member's or organization's
   * `conversationId` is NOT_FOUND. Reads only; tools run in a read-only transaction.
   */
  ask: ask.input(askInput).output(askOutput),
  /** ai.view. The member's own conversation (latest when absent) and the empty panel's examples. */
  conversation: ask.input(conversationInput).output(conversationOutput),
}
