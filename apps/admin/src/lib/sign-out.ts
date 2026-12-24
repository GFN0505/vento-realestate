import type { QueryClient } from '@tanstack/react-query'
import { endSession } from '@vento/ui/account/sign-out'
import { consoleGate } from '@/features/gate/console-gate'

/**
 * Sign out of the console: the session ends, every cached answer goes, and the console window
 * closes on this tab. The console keeps nothing else on the device. Load it lazily: it brings
 * in the Better Auth client.
 */
export async function signOut(queryClient: QueryClient): Promise<void> {
  await endSession(queryClient, () => consoleGate.reset())
}
