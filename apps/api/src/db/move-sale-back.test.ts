import { describe, expect, it } from 'vitest'
import { NOT_LOCAL_MESSAGE } from '@/lib/local-only'
import { throwingDb } from '@/test/throwing-db'
import { moveSaleBack } from './seed-receipts'

// moveSaleBack writes past the guards, so it checks for itself that the database is local.

describe('moveSaleBack', () => {
  it('refuses a database that is not local, before touching it', async () => {
    const id = '01936f1e-8b2a-7c3d-9e4f-5a6b7c8d9e0f'
    await expect(
      moveSaleBack(throwingDb(), id, id, 30, {
        NODE_ENV: 'development',
        DATABASE_URL: 'postgres://app:pw@db.example.com:5432/vento',
      }),
    ).rejects.toThrow(NOT_LOCAL_MESSAGE)
  })

  it('refuses in production even on a local database', async () => {
    const id = '01936f1e-8b2a-7c3d-9e4f-5a6b7c8d9e0f'
    await expect(
      moveSaleBack(throwingDb(), id, id, 30, {
        NODE_ENV: 'production',
        DATABASE_URL: 'postgres://app:pw@localhost:5432/vento',
      }),
    ).rejects.toThrow(NOT_LOCAL_MESSAGE)
  })
})
