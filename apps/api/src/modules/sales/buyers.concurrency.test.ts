import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { contacts, organizationDataKeys } from '@/db/schema'
import { activeDataKey } from '@/pii/keyring'
import { createMemoryStorage } from '@/storage/memory-driver'
import { uniqueSuffix } from '@/test/db'
import { createBuyer, createKycFile, createMember, createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { completeKyc } from './buyers.test-world'

// Real commits on separate pool connections (plan §11 *Concurrency*): the contact-keys and
// kyc-ids locks, the data key's unique index and the KYC version make each race end one way.

const RACES = { timeout: 30_000 }

const outcome = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled'
    ? 'ok'
    : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason ?? ''}`

async function freshOrg() {
  const org = await createOrganization(db, { name: `Race buyers ${uniqueSuffix()}`.slice(0, 80) })
  const grace = await createMember(db, org, { role: 'sales', name: 'Grace Umeh' })
  const ngozi = await createMember(db, org, { role: 'land_legal', name: 'Ngozi Adeyemi' })
  const storage = createMemoryStorage()
  const as = (user: typeof grace.user) =>
    clientAs(db, user, { activeOrganizationId: org.id, storage }).client
  return { org, grace, ngozi, storage, as }
}

describe('buyers and KYC under concurrent requests', RACES, () => {
  it('lets one of two creates with the same phone through; the other sees the duplicate', async () => {
    const w = await freshOrg()
    const add = (name: string) =>
      w.as(w.grace.user).sales.buyers.create({
        kind: 'individual',
        name,
        phone: '+447700900321',
        country: 'GB',
      })
    const results = (await Promise.allSettled([add('Ifeoma Nnaji'), add('Ifeoma N.')])).map(outcome)
    expect(results.sort()).toEqual(['CONFLICT:possible_duplicate', 'ok'])
    const rows = await db.select().from(contacts).where(eq(contacts.organizationId, w.org.id))
    expect(rows).toHaveLength(1)
  })

  it('makes one data key when two first encryptions race', async () => {
    const w = await freshOrg()
    const [a, b] = await Promise.all([activeDataKey(db, w.org.id), activeDataKey(db, w.org.id)])
    expect(a.id).toBe(b.id)
    expect(a.key.equals(b.key)).toBe(true)
    const keys = await db
      .select()
      .from(organizationDataKeys)
      .where(eq(organizationDataKeys.organizationId, w.org.id))
    expect(keys).toHaveLength(1)
  })

  it('makes one of verify and save of the same KYC stale', async () => {
    const w = await freshOrg()
    const chidi = await createBuyer(db, w.org, { phone: '+447911000111' })
    const scan = await createKycFile(db, w.org, { uploadedBy: w.grace.user, storage: w.storage })
    const saved = await w.as(w.grace.user).sales.kyc.save(completeKyc(chidi.id, 1, scan.id))
    const results = (
      await Promise.allSettled([
        w
          .as(w.ngozi.user)
          .sales.kyc.verify({ contactId: chidi.id, expectedVersion: saved.version }),
        w.as(w.grace.user).sales.kyc.save({
          contactId: chidi.id,
          expectedVersion: saved.version,
          occupation: 'Civil engineer',
        }),
      ])
    ).map(outcome)
    expect(results.sort()).toEqual(['CONFLICT:stale', 'ok'])
  })

  it('refuses one of two saves of the same NIN on different buyers', async () => {
    const w = await freshOrg()
    const [a, b] = [
      await createBuyer(db, w.org, {
        name: 'Tunde Bakare',
        phone: '+2348051182290',
        country: 'NG',
      }),
      await createBuyer(db, w.org, { name: 'Tunde B.', phone: '+2348051182291', country: 'NG' }),
    ]
    const save = (contactId: string) =>
      w.as(w.grace.user).sales.kyc.save({
        contactId,
        expectedVersion: 1,
        idType: 'nin',
        idNumber: '00098765432',
      })
    const results = (await Promise.allSettled([save(a.id), save(b.id)])).map(outcome)
    expect(results.sort()).toEqual(['CONFLICT:id_number_taken', 'ok'])
  })
})
