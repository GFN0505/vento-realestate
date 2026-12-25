import { ORPCError } from '@orpc/client'
import { isNetworkFailure } from '@vento/ui/lib/error-data'

// The panel's own words. The spec's fixed lines (placeholder, empty, working, footer, offline,
// full, unavailable, limit) are `ASK_COPY` and `askLimitReachedCopy` in shared, the same the
// server sends.

export const ASK_UI = {
  title: 'Ask',
  description: 'Ask about your business. Ask only reads; it never changes anything.',
  newConversation: 'New conversation',
  tryAgain: 'Try again',
  send: 'Send',
  examples: 'Try asking',
  suggestions: 'Worth a look',
  loadFailed: "Couldn't load your conversation.",
  retry: 'Retry',
  erased: 'This question was erased after 90 days.',
  stillWorking: 'Still being worked out. Check back in a moment.',
  counter: (length: number, max: number) => `${length} of ${max} characters`,
} as const

/** What a failed send says: the connection, the server's own words for its limits, or retry. */
export function askErrorText(error: unknown): string {
  if (isNetworkFailure(error))
    return "Your question didn't reach Vento Real Estate. Check your connection and try again."
  if (error instanceof ORPCError && error.code === 'TOO_MANY_REQUESTS') return error.message
  return "Ask couldn't answer that just now. Try again."
}
