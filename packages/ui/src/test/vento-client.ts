import { createORPCClient } from '@orpc/client'
import { RPCLink } from '@orpc/client/fetch'
import { createTanstackQueryUtils } from '@orpc/tanstack-query'
import type { PersonalClient, VentoClient } from '../account/client-context'

/** A plain client for tests, as the console's will be: same origin, no extra headers. */
export function testVentoClient(): VentoClient {
  const client: PersonalClient = createORPCClient(
    new RPCLink({ url: () => `${window.location.origin}/rpc` }),
  )
  return { client, orpc: createTanstackQueryUtils(client) }
}
