import { CALL_OUTCOMES } from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  check,
  date,
  foreignKey,
  index,
  pgEnum,
  pgTable,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { users } from './auth'
import { contacts } from './contacts'
import { organizations } from './organization'
import { subscriptions } from './subscriptions'

// Sales slice 7 (plan §3): calls with the buyer about one sale. Append-only: a wrong log is
// corrected by logging another (0079 refuses deletes, and every update but removing the note,
// once: it may hold personal data the buyer asks to have erased, NDPA). Owned by the sale's company
// (non-negotiable 10). The sale's promise to pay is worked out on read: the newest call's
// `promise_on` while it is today or later.

export const callOutcome = pgEnum('call_outcome', CALL_OUTCOMES)

export const salesCalls = pgTable(
  'sales_calls',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    entityId: uuid().notNull(),
    subscriptionId: uuid().notNull(),
    /** The sale's buyer (0079 checks it). */
    contactId: uuid().notNull(),
    outcome: callOutcome().notNull(),
    note: text(),
    /** Exactly for `promised_to_pay`: today to 30 days ahead in Lagos when logged (0079). */
    promiseOn: date({ mode: 'string' }),
    loggedByUserId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    /** The note was removed (NDPA: it may hold personal data); the only change 0079 allows. */
    noteRemovedAt: timestamptz(),
    noteRemovedByUserId: uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    unique('sales_calls_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'sales_calls_subscription_fk',
      columns: [t.organizationId, t.subscriptionId, t.entityId],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.entityId],
    }),
    foreignKey({
      name: 'sales_calls_contact_fk',
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contacts.organizationId, contacts.id],
    }),
    // The sale's newest call by id (uuidv7): last contact, the promise, the history card.
    index('sales_calls_org_subscription_idx').on(t.organizationId, t.subscriptionId, t.id.desc()),
    // Home's "promised to pay today" and the reminder job's pause.
    index('sales_calls_org_promise_idx')
      .on(t.organizationId, t.promiseOn)
      .where(sql`${t.promiseOn} is not null`),
    index('sales_calls_org_contact_idx').on(t.organizationId, t.contactId),
    index('sales_calls_logged_by_idx').on(t.loggedByUserId),
    index('sales_calls_note_removed_by_idx').on(t.noteRemovedByUserId),
    check(
      'sales_calls_promise_with_outcome',
      sql`(${t.outcome} = 'promised_to_pay') = (${t.promiseOn} is not null)`,
    ),
    check(
      'sales_calls_note_removed_together',
      sql`(${t.noteRemovedAt} is null) = (${t.noteRemovedByUserId} is null) and (${t.noteRemovedAt} is null or ${t.note} is null)`,
    ),
    check(
      'sales_calls_note_length',
      sql`${t.note} is null or char_length(${t.note}) between 1 and 500`,
    ),
  ],
)
