import type { QueryClient } from '@tanstack/react-query'
import { authClient } from './auth-client'
import { resetForNewSession } from './me-query'

/**
 * The steps every app takes to sign out: end the session, let the app forget what this device
 * kept for the person (`forget`, e.g. the customer app's recent pages and entity choices), then
 * drop every cached answer. Load it lazily: it brings in the Better Auth client.
 */
export async function endSession(queryClient: QueryClient, forget?: () => void): Promise<void> {
  await authClient.signOut()
  forget?.()
  resetForNewSession(queryClient)
}
