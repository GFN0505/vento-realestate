import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createOrganization } from '@/test/factories'
import { DecryptError } from './crypto'
import { openValue, sealValue } from './sealed-values'

describe('sealed values', () => {
  it('opens what it sealed, and never holds the plain value', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const ref = { organizationId: org.id, rowId: org.owner.id, field: 'price_sheet_link' }
      const sealed = await sealValue(tx, ref, 'Xk3secret-token-value')
      expect(sealed.ciphertext.includes(Buffer.from('Xk3secret'))).toBe(false)
      expect(await openValue(tx, ref, sealed)).toBe('Xk3secret-token-value')
    }))

  it('refuses to open for another row, field or organization', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const other = await createOrganization(tx)
      const ref = { organizationId: org.id, rowId: org.owner.id, field: 'price_sheet_link' }
      const sealed = await sealValue(tx, ref, 'token')
      await expect(openValue(tx, { ...ref, rowId: other.owner.id }, sealed)).rejects.toBeInstanceOf(
        DecryptError,
      )
      await expect(openValue(tx, { ...ref, field: 'other' }, sealed)).rejects.toBeInstanceOf(
        DecryptError,
      )
      await expect(openValue(tx, { ...ref, organizationId: other.id }, sealed)).rejects.toThrow()
    }))
})
