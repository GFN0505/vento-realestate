import type { DbOrTx } from '@/db/client'
import { openIntegrationSecret, type SealedSecret } from '@/pii/integration-secrets'
import type { PaystackGateway, PaystackTransport } from './gateway'

// A gateway bound to one company's stored Paystack connection (plan §5; decision 0061). This
// file and the webhook verifier are the only callers of `openIntegrationSecret`
// (module-boundaries.test.ts): the opened key goes straight into the transport and never leaves
// here, so no service, log, audit row or error ever holds it.

/** The stored connection's sealed key: a `paystack_connections` row (slice 11 PR 2). */
export type StoredConnection = {
  organizationId: string
  id: string
  secretKey: SealedSecret
}

export type PaystackDeps = { transport: PaystackTransport }

export async function paystackFor(
  db: DbOrTx,
  connection: StoredConnection,
  deps: PaystackDeps,
): Promise<PaystackGateway> {
  const secretKey = await openIntegrationSecret(
    db,
    { organizationId: connection.organizationId, connectionId: connection.id, field: 'secret_key' },
    connection.secretKey,
  )
  return deps.transport.bind(secretKey, { organizationId: connection.organizationId })
}
