import { createORPCClient, ORPCError } from '@orpc/client'
import { RPCLink } from '@orpc/client/fetch'
import type { ContractRouterClient } from '@orpc/contract'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'
import type { Contract, NotFoundData } from '@vento/shared'
import type { ConsoleContract } from '@vento/shared/console'
import type { VentoClient } from '@vento/ui/account/client-context'
import { connection } from '@vento/ui/lib/connection'
import { isNetworkFailure } from '@vento/ui/lib/error-data'
import { consoleGate } from '@/features/gate/console-gate'

/**
 * The personal procedures the console surface serves: `CONSOLE_SURFACE_PERSONAL` in
 * apps/api/src/router.ts (every `account.*` except `switchOrganization`; staff have no
 * organization). Keep the two in step; the API's router walk checks its side.
 */
type ConsoleAccount = Pick<
  Contract['account'],
  | 'me'
  | 'passwordResetInfo'
  | 'security'
  | 'confirmPassword'
  | 'updateName'
  | 'passkeys'
  | 'sessions'
>

/** What the console surface serves (plan §4): `console.*` and those personal procedures. */
type ConsoleRouter = { console: ConsoleContract; account: ConsoleAccount }
type ConsoleReason = NonNullable<NotFoundData>['reason']

/** Why the console refused, when it's about the window or two-step (super-admins only). */
export function consoleRefusal(error: unknown): ConsoleReason | null {
  if (!(error instanceof ORPCError) || error.code !== 'NOT_FOUND') return null
  const data: unknown = error.data
  if (typeof data !== 'object' || data === null || !('reason' in data)) return null
  return data.reason === 'console_window_closed' || data.reason === 'console_two_step_required'
    ? data.reason
    : null
}

/**
 * A closed window asks "Confirm it's you", then sends the same request again: same input, so a
 * change keeps its idempotency key and can't apply twice. Backing out fails it with its own error.
 */
export async function proveAndRetry<T>(next: () => Promise<T>): Promise<T> {
  try {
    return await next()
  } catch (error) {
    if (isNetworkFailure(error)) connection.reportNetworkFailure()
    const reason = consoleRefusal(error)
    if (reason === 'console_two_step_required') consoleGate.twoStepMissing()
    if (reason === 'console_window_closed' && (await consoleGate.prove())) return next()
    throw error
  }
}

/**
 * The admin app's one link to `/rpc`, same origin (plan §9.1): no tab-organization header, no
 * availability or organization-change handling (the customer app's). A dropped connection is
 * reported to the offline banner (in proveAndRetry), and UNAUTHORIZED reaches the query client,
 * which opens Session expired over the page so nothing typed is lost.
 */
const link = new RPCLink({
  url: () => `${window.location.origin}/rpc`,
  interceptors: [({ next }) => proveAndRetry(() => next())],
})

export const consoleClient: ContractRouterClient<ConsoleRouter> = createORPCClient(link)

/** `consoleOrpc.console.organizations.list.queryOptions({ input })`. Keys start with "console". */
export const consoleOrpc = createTanstackQueryUtils(consoleClient)

/** Every console query, for invalidating after a change. */
export const consoleKey = () => consoleOrpc.console.key()

/**
 * The account layer's client (`@vento/ui/account`): the same link, personal procedures only.
 * Widened to the full `account` type the layer is written against: of those it calls only
 * `switchOrganization` is missing here, and it does so only from the customer app's organization
 * switcher, which the admin app doesn't have.
 */
export const vento = { client: consoleClient, orpc: consoleOrpc } as unknown as VentoClient
