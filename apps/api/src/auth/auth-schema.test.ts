import { authSessionFields, consoleSessionFields } from '@vento/shared'
import { getSchema } from 'better-auth/db'
import { getTableColumns, sql } from 'drizzle-orm'
import type { PgTable } from 'drizzle-orm/pg-core'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import {
  accounts,
  knownDevices,
  passkeys,
  sessions,
  twoFactors,
  users,
  verifications,
} from '@/db/schema'
import { createMemoryTransport } from '@/email/transports/memory'
import { env } from '@/env'
import { originFor } from '@/lib/surface'
import { createAuth } from './auth'
import { webAuthnSettings } from './webauthn-settings'

// We write Better Auth's tables by hand (decision 0010). This fails when an upgrade expects a
// column we don't have: diff `npx auth generate` against db/schema/auth.ts and add it.
const ours: Record<string, PgTable> = {
  user: users,
  session: sessions,
  account: accounts,
  verification: verifications,
  twoFactor: twoFactors,
  passkey: passkeys,
}

describe('Better Auth schema', () => {
  const expected = getSchema(
    createAuth({ db, mailer: createMemoryTransport(), surface: 'app' }).options,
  )

  it('has a table for every model Better Auth uses', () => {
    expect(Object.keys(expected).sort()).toEqual(Object.keys(ours).sort())
  })

  it.each(Object.keys(ours))('%s has every field Better Auth expects', (model) => {
    const table = ours[model]
    const fields = Object.keys(expected[model]?.fields ?? {})
    const columns = table ? Object.keys(getTableColumns(table)) : []
    expect(fields.filter((f) => !columns.includes(f))).toEqual([])
  })
})

describe('session fields', () => {
  // A default would overwrite a rotated session's value (see auth/fields.ts).
  it('include the console fields, with no default', () => {
    for (const [name, field] of Object.entries(consoleSessionFields)) {
      expect(authSessionFields).toHaveProperty(name)
      expect(field).not.toHaveProperty('defaultValue')
    }
  })
})

describe('WebAuthn settings', () => {
  // The console checks passkeys itself (admin-console plan §4.3): both must use the same party.
  // Each surface has its own fixed relying party (decision 0067).
  it.each([
    ['app', env.WEB_ORIGIN],
    ['console', env.ADMIN_ORIGIN],
  ] as const)('are the ones the %s passkey plugin was given', (surface, origin) => {
    const auth = createAuth({ db, mailer: createMemoryTransport(), surface })
    const plugin = auth.options.plugins?.find((p) => p.id === 'passkey') as
      | { options?: { rpID?: string; origin?: string } }
      | undefined
    const ours = webAuthnSettings(originFor(surface))
    expect(plugin?.options).toMatchObject({ rpID: ours.rpID, origin: ours.origin })
    expect(ours.origin).toBe(new URL(origin).origin)
  })
})

describe('identity tables', () => {
  // Passkeys and known devices belong to a person, not an organization (decision 0010).
  it.each([
    ['passkeys', passkeys],
    ['known_devices', knownDevices],
  ])('%s has no organization_id', (_name, table) => {
    expect(Object.keys(getTableColumns(table))).not.toContain('organizationId')
  })

  it('names the credential column credential_id, as Better Auth reads it', () => {
    expect(getTableColumns(passkeys).credentialID.name).toBe('credential_id')
  })
})

describe('rate limiting', () => {
  it('keeps per-IP counters in memory, so full IP addresses never reach the database', async () => {
    const auth = createAuth({
      db,
      mailer: createMemoryTransport(),
      rateLimit: true,
      surface: 'app',
    })
    expect(auth.options.rateLimit?.storage).toBe('memory')
    const result = await db.execute<{ t: string | null }>(
      sql`select to_regclass('public.rate_limits') as t`,
    )
    expect(result.rows[0]?.t).toBeNull()
  })
})
