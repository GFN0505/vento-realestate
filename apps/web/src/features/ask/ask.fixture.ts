import type { AskOutput, AskReply, ConversationOutput } from '@vento/shared'

// Replies as the server sends them, for the panel's tests (lane B's mock answers in e2e).

export const CONVERSATION = '01900000-0000-7000-8000-00000000c001'

export const EXAMPLES = [
  'How much is overdue, and where?',
  'How much did we collect this month?',
  'Are we over budget anywhere?',
]

export function emptyConversation(): ConversationOutput {
  return { conversation: null, examples: EXAMPLES }
}

export function reply(patch: Partial<AskReply> = {}): AskReply {
  return {
    kind: 'answered',
    answer: '₦186,400,000 is overdue across 14 sales in Parkview.',
    basis: 'Based on 14 sales you have access to.',
    suggestions: [],
    links: [{ key: 'overdue_buyers', label: 'Overdue buyers · Parkview', href: '/sales/overdue' }],
    ...patch,
  }
}

let position = 0
export function answer(question: string, patch: Partial<AskReply> = {}, full = false): AskOutput {
  position += 1
  return {
    conversationId: CONVERSATION,
    turn: {
      id: `01900000-0000-7000-8000-${String(position).padStart(12, '0')}`,
      position,
      askedAt: '2026-12-24T10:00:00.000Z',
      question,
      reply: reply(patch),
    },
    full,
  }
}
