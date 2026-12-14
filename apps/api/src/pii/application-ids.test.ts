import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createOrganization } from '@/test/factories'
import { applicationIdRef, resealForContact, sealApplicationId } from './application-ids'
import { DecryptError } from './crypto'
import { idHash, openIdNumber } from './id-numbers'
import { openValue } from './sealed-values'

const NIN = { type: 'nin' as const, country: null, number: '70123456789' }

describe('application ID numbers (decision 0047)', () => {
  it('seal for the application only, never holding the number in the clear', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const applicationId = randomUUID()
      const sealed = await sealApplicationId(tx, org.id, applicationId, NIN)
      expect(sealed.last4).toBe('6789')
      expect(sealed.ciphertext.includes(Buffer.from(NIN.number))).toBe(false)
      const ref = applicationIdRef(org.id, applicationId)
      expect(await openValue(tx, ref, sealed)).toBe(NIN.number)
      await expect(openValue(tx, { ...ref, rowId: randomUUID() }, sealed)).rejects.toBeInstanceOf(
        DecryptError,
      )
      await expect(openValue(tx, { ...ref, field: 'id_number' }, sealed)).rejects.toBeInstanceOf(
        DecryptError,
      )
    }))

  it('hash the same way as KYC, so the duplicate check compares them directly', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const sealed = await sealApplicationId(tx, org.id, randomUUID(), NIN)
      expect(sealed.hash.equals(await idHash(tx, org.id, NIN))).toBe(true)
      const passport = { type: 'passport' as const, country: 'GB', number: NIN.number }
      expect(sealed.hash.equals(await idHash(tx, org.id, passport))).toBe(false)
    }))

  it('re-seal for the buyer on Accept: opens only as that contact’s, with the same hash', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const applicationId = randomUUID()
      const contactId = randomUUID()
      const sealed = await sealApplicationId(tx, org.id, applicationId, NIN)
      const kyc = await resealForContact(tx, org.id, applicationId, sealed, contactId, NIN)
      expect(kyc.hash.equals(sealed.hash)).toBe(true)
      expect(kyc.last4).toBe('6789')
      expect(kyc.ciphertext.equals(sealed.ciphertext)).toBe(false)
      const ref = { organizationId: org.id, contactId }
      expect(await openIdNumber(tx, ref, kyc)).toBe(NIN.number)
      await expect(
        openIdNumber(tx, { ...ref, contactId: randomUUID() }, kyc),
      ).rejects.toBeInstanceOf(DecryptError)
      await expect(
        resealForContact(tx, org.id, randomUUID(), sealed, contactId, NIN),
      ).rejects.toBeInstanceOf(DecryptError)
    }))
})
