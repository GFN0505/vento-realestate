import { sql } from 'drizzle-orm'
import {
  check,
  customType,
  index,
  pgEnum,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { organizations } from './organization'

// Encrypted personal IDs (decision 0041): one data key per organization, stored wrapped under the
// key-encryption key from the environment. Never returned by a procedure, never deleted (except
// by Vento when an organization's data is erased: deleting its key makes every ID unreadable).

/** Raw bytes (ciphertexts, hashes, wrapped keys): a Buffer in TS, never text. */
export const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
})

export const DATA_KEY_PURPOSES = ['pii'] as const
export const DATA_KEY_STATUSES = ['active', 'retired'] as const
export const dataKeyPurpose = pgEnum('data_key_purpose', DATA_KEY_PURPOSES)
export const dataKeyStatus = pgEnum('data_key_status', DATA_KEY_STATUSES)

export const organizationDataKeys = pgTable(
  'organization_data_keys',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    purpose: dataKeyPurpose().notNull().default('pii'),
    /** iv ‖ the 32-byte key encrypted under the KEK ‖ tag: 60 bytes. */
    wrappedKey: bytea().notNull(),
    /** The KEK it is wrapped under ("k2"), so a rewrap knows which ones to redo. */
    kekId: text().notNull(),
    status: dataKeyStatus().notNull().default('active'),
    retiredAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    unique('organization_data_keys_org_id_unique').on(t.organizationId, t.id),
    // One active key per organization and purpose: the first encryption creates it, race-safe.
    uniqueIndex('organization_data_keys_active_unique')
      .on(t.organizationId, t.purpose)
      .where(sql`${t.status} = 'active'`),
    index('organization_data_keys_kek_idx').on(t.kekId),
    check('organization_data_keys_wrapped_length', sql`octet_length(${t.wrappedKey}) = 60`),
    check('organization_data_keys_kek_id_format', sql`${t.kekId} ~ '^k[0-9]{1,4}$'`),
    check(
      'organization_data_keys_retired_at',
      sql`(${t.status} = 'retired') = (${t.retiredAt} is not null)`,
    ),
  ],
)
