import { randomBytes } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { organizationDataKeys } from '@/db/schema'
import { env } from '@/env'
import { open, seal } from './crypto'
import { type Keyring, LOCAL_PII_KEKS, parseKeks } from './kek-format'

// Envelope keys (decision 0041): KEKs from the environment wrap one data key (DEK) per
// organization, stored in organization_data_keys. This file is the seam a cloud KMS would
// replace. Unwrapped data keys are cached per process and keyring; they are never logged.

export type DataKey = { id: string; key: Buffer }

const DEK_BYTES = 32

let fromEnv: Keyring | null = null

/** The keyring from PII_KEKS (env.ts refused a bad one at startup); the placeholder locally. */
export function keyring(): Keyring {
  if (fromEnv) return fromEnv
  if (!env.PII_KEKS && env.NODE_ENV === 'production') {
    throw new Error('PII_KEKS is not set')
  }
  fromEnv = parseKeks(env.PII_KEKS ?? LOCAL_PII_KEKS)
  return fromEnv
}

/** Binds a wrapped key to its organization, so it can't be copied to another one. */
const dekAad = (organizationId: string) => `vento:pii:dek:v1|${organizationId}`

export function wrapDataKey(ring: Keyring, organizationId: string, dek: Buffer): Buffer {
  return seal(ring.current.key, dek, dekAad(organizationId))
}

/** Unwraps with the KEK it names; fails loudly (never with the key) when that KEK is missing. */
export function unwrapDataKey(
  ring: Keyring,
  organizationId: string,
  row: { kekId: string; wrappedKey: Buffer },
): Buffer {
  const kek = ring.all.get(row.kekId)
  if (!kek) {
    throw new Error(
      `PII_KEKS has no key ${row.kekId}: add it back (behind the current one) and run pnpm pii rewrap`,
    )
  }
  return open(kek, row.wrappedKey, dekAad(organizationId))
}

const caches = new WeakMap<Keyring, Map<string, Buffer>>()

function cached(ring: Keyring, row: { id: string; kekId: string }, unwrap: () => Buffer): Buffer {
  let cache = caches.get(ring)
  if (!cache) {
    cache = new Map()
    caches.set(ring, cache)
  }
  const key = `${row.id}:${row.kekId}`
  const hit = cache.get(key)
  if (hit) return hit
  const dek = unwrap()
  cache.set(key, dek)
  return dek
}

const keyColumns = {
  id: organizationDataKeys.id,
  kekId: organizationDataKeys.kekId,
  wrappedKey: organizationDataKeys.wrappedKey,
}

/**
 * The organization's active data key, made on first use: insert-if-missing, then read, so two
 * first encryptions at once still end with one key.
 */
export async function activeDataKey(
  db: DbOrTx,
  organizationId: string,
  ring: Keyring = keyring(),
): Promise<DataKey> {
  const active = and(
    eq(organizationDataKeys.organizationId, organizationId),
    eq(organizationDataKeys.purpose, 'pii'),
    eq(organizationDataKeys.status, 'active'),
  )
  let [row] = await db.select(keyColumns).from(organizationDataKeys).where(active)
  if (!row) {
    await db
      .insert(organizationDataKeys)
      .values({
        organizationId,
        purpose: 'pii',
        wrappedKey: wrapDataKey(ring, organizationId, randomBytes(DEK_BYTES)),
        kekId: ring.current.id,
      })
      .onConflictDoNothing({
        target: [organizationDataKeys.organizationId, organizationDataKeys.purpose],
        where: sql`${organizationDataKeys.status} = 'active'`,
      })
    ;[row] = await db.select(keyColumns).from(organizationDataKeys).where(active)
  }
  if (!row) throw new Error('The data key could not be created')
  const found = row
  return {
    id: found.id,
    key: cached(ring, found, () => unwrapDataKey(ring, organizationId, found)),
  }
}

/** A data key by id (active or retired), to open a value sealed under it. */
export async function dataKeyById(
  db: DbOrTx,
  organizationId: string,
  keyId: string,
  ring: Keyring = keyring(),
): Promise<DataKey> {
  const [row] = await db
    .select(keyColumns)
    .from(organizationDataKeys)
    .where(
      and(
        eq(organizationDataKeys.organizationId, organizationId),
        eq(organizationDataKeys.id, keyId),
      ),
    )
  if (!row) throw new Error('The data key is missing')
  return { id: row.id, key: cached(ring, row, () => unwrapDataKey(ring, organizationId, row)) }
}
