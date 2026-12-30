import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents } from '@/db/schema'
import { recordAudit } from '@/modules/audit/audit.service'
import { DecryptError } from '@/pii/crypto'
import { sealIntegrationSecret } from '@/pii/integration-secrets'
import { withRollback } from '@/test/db'
import { createOrganization } from '@/test/factories'
import { paystackFor } from './client'
import { paystackFailure, scriptedGateway } from './scripted'

// `paystackFor` (Finance slice 11 plan §5): a gateway bound to one company's sealed key, never
// another organization's or another connection's; and a planted key in an audit row.

const KEY = 'sk_test_PLANTEDsecret0000a91c'

describe('a gateway for a stored connection', () => {
  it('binds the opened key, and hands it to nothing else', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const ref = { organizationId: org.id, connectionId: org.owner.id }
      const secretKey = await sealIntegrationSecret(tx, { ...ref, field: 'secret_key' }, KEY)
      const transport = scriptedGateway({ checkKey: [paystackFailure('rejected', 401)] })
      const connection = { organizationId: org.id, id: org.owner.id, secretKey }
      const gateway = await paystackFor(tx, connection, { transport })
      const result = await gateway.checkKey()
      expect(transport.calls.map((c) => c.secretKey)).toEqual([KEY])
      expect(JSON.stringify([gateway, result, connection])).not.toContain('PLANTED')
    }))

  it('refuses a key sealed for another organization or connection, binding nothing', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const other = await createOrganization(tx)
      const secretKey = await sealIntegrationSecret(
        tx,
        { organizationId: org.id, connectionId: org.owner.id, field: 'secret_key' },
        KEY,
      )
      const transport = scriptedGateway()
      await expect(
        paystackFor(tx, { organizationId: org.id, id: other.owner.id, secretKey }, { transport }),
      ).rejects.toBeInstanceOf(DecryptError)
      const stolen = { organizationId: other.id, id: org.owner.id, secretKey }
      const error = await paystackFor(tx, stolen, { transport }).catch((e: Error) => e)
      expect(error).toBeInstanceOf(Error)
      expect(String(error)).not.toContain('PLANTED')
      expect(transport.calls).toEqual([])
    }))
})

describe('a planted key in the audit trail', () => {
  it('is in no column of the stored row, whatever it was called', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await recordAudit(tx, {
        organizationId: org.id,
        action: 'organization.updated',
        actor: { userId: org.owner.id, name: 'Olumide Bankole' },
        target: { type: 'organization' },
        before: { secretKey: KEY, value: KEY },
        after: { nested: { list: [KEY, { note: `pasted ${KEY}` }] }, header: `Bearer ${KEY}` },
        metadata: { error: `Invalid key "${KEY}"`, env: `PAYSTACK_KEY=${KEY}`, last4: 'a91c' },
      })
      const rows = await tx.select().from(auditEvents).where(eq(auditEvents.organizationId, org.id))
      expect(rows).toHaveLength(1)
      expect(JSON.stringify(rows)).not.toMatch(/PLANTED|sk_test_/)
      expect(rows[0]?.metadata).toEqual({ last4: 'a91c' })
    }))
})
