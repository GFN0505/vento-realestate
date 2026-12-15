import {
  REMINDER_AML_PAUSE_DAYS_DEFAULT,
  REMINDER_CHANNELS,
  REMINDER_FAILURES,
  REMINDER_KINDS,
  REMINDER_STAGES,
  REMINDER_STATUSES,
  type ReminderFacts,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  foreignKey,
  index,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { users } from './auth'
import { contacts } from './contacts'
import { organizations } from './organization'
import { scheduleRows } from './schedules'
import { subscriptions } from './subscriptions'

// Payments slice 4 (Sales slice 7 plan §3, decision 0052): reminders to buyers. A reminder is
// committed (`sending`) before its email goes, so a crash can lose one but never send it twice;
// at most one per sale per Lagos day, automatic and manual together. Each schedule row and stage
// an automatic reminder covers is recorded once, for good. 0081 keeps the flow.

const failures = REMINDER_FAILURES.map((f) => `'${f}'`).join(', ')

export const reminderKind = pgEnum('reminder_kind', REMINDER_KINDS)
export const reminderChannel = pgEnum('reminder_channel', REMINDER_CHANNELS)
export const reminderStatus = pgEnum('reminder_status', REMINDER_STATUSES)
export const reminderStage = pgEnum('reminder_stage', REMINDER_STAGES)

/** One row per organization, created on the first change (absent = reminders off). */
export const paymentSettings = pgTable(
  'payment_settings',
  {
    organizationId: uuid()
      .primaryKey()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    remindersOn: boolean().notNull().default(false),
    remindersChangedByUserId: uuid().references((): AnyPgColumn => users.id, {
      onDelete: 'restrict',
    }),
    remindersChangedAt: timestamptz(),
    /**
     * Days reminders stay off a sale after a receipt on it is reversed for AML review: a reminder
     * then could tip the buyer off. Configuration (statutory rules are data), 90 to start.
     */
    reminderAmlPauseDays: smallint().notNull().default(REMINDER_AML_PAUSE_DAYS_DEFAULT),
    ...timestamps,
  },
  (t) => [
    index('payment_settings_changed_by_idx').on(t.remindersChangedByUserId),
    check('payment_settings_aml_pause_days', sql`${t.reminderAmlPauseDays} between 0 and 3650`),
    check(
      'payment_settings_changed_together',
      sql`(${t.remindersChangedByUserId} is null) = (${t.remindersChangedAt} is null)`,
    ),
  ],
)

export const paymentReminders = pgTable(
  'payment_reminders',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    entityId: uuid().notNull(),
    subscriptionId: uuid().notNull(),
    /** The sale's buyer, the only person a reminder goes to (0081 checks it). */
    contactId: uuid().notNull(),
    kind: reminderKind().notNull(),
    channel: reminderChannel().notNull().default('email'),
    /** The Lagos day it was sent: one reminder per sale per day. */
    sentOn: date({ mode: 'string' }).notNull(),
    status: reminderStatus().notNull().default('sending'),
    attempts: smallint().notNull().default(1),
    /** The mailer's failure kind only, never its message. */
    failure: text(),
    /** Who pressed **Send reminder**; null for automatic reminders. */
    sentByUserId: uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    /** What the message said (rows, amounts, due dates, the account); no email, phone or name. */
    facts: jsonb().$type<ReminderFacts>().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('payment_reminders_org_id_unique').on(t.organizationId, t.id),
    // Reminder rows point here with their subscription, so a row of another sale can't join.
    unique('payment_reminders_org_id_subscription_unique').on(
      t.organizationId,
      t.id,
      t.subscriptionId,
    ),
    foreignKey({
      name: 'payment_reminders_subscription_fk',
      columns: [t.organizationId, t.subscriptionId, t.entityId],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.entityId],
    }),
    foreignKey({
      name: 'payment_reminders_contact_fk',
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contacts.organizationId, contacts.id],
    }),
    uniqueIndex('payment_reminders_one_a_day').on(t.subscriptionId, t.sentOn),
    // The sale's newest reminder by id (uuidv7): last contact and the history card.
    index('payment_reminders_org_subscription_idx').on(
      t.organizationId,
      t.subscriptionId,
      t.id.desc(),
    ),
    index('payment_reminders_org_contact_idx').on(t.organizationId, t.contactId),
    // The job's tidy-up: sends that never reported back, and failures to retry.
    index('payment_reminders_open_idx')
      .on(t.status, t.updatedAt)
      .where(sql`${t.status} in ('sending', 'failed')`),
    index('payment_reminders_sent_by_idx').on(t.sentByUserId),
    check(
      'payment_reminders_manual_has_sender',
      sql`(${t.kind} = 'manual') = (${t.sentByUserId} is not null)`,
    ),
    check('payment_reminders_attempts', sql`${t.attempts} between 1 and 3`),
    check(
      'payment_reminders_failure_kind',
      sql.raw(
        `(status = 'failed') = (failure is not null) and (failure is null or failure in (${failures}))`,
      ),
    ),
  ],
)

/** Each schedule row and stage an automatic reminder covered: never sent twice (decision 0052). */
export const paymentReminderRows = pgTable(
  'payment_reminder_rows',
  {
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    reminderId: uuid().notNull(),
    subscriptionId: uuid().notNull(),
    scheduleRowId: uuid().notNull(),
    stage: reminderStage().notNull(),
    ...timestamps,
  },
  (t) => [
    primaryKey({ name: 'payment_reminder_rows_pk', columns: [t.reminderId, t.scheduleRowId] }),
    uniqueIndex('payment_reminder_rows_once').on(t.scheduleRowId, t.stage),
    // The reminder and the row belong to the same sale (and organization).
    foreignKey({
      name: 'payment_reminder_rows_reminder_fk',
      columns: [t.organizationId, t.reminderId, t.subscriptionId],
      foreignColumns: [
        paymentReminders.organizationId,
        paymentReminders.id,
        paymentReminders.subscriptionId,
      ],
    }),
    foreignKey({
      name: 'payment_reminder_rows_row_fk',
      columns: [t.organizationId, t.scheduleRowId, t.subscriptionId],
      foreignColumns: [scheduleRows.organizationId, scheduleRows.id, scheduleRows.subscriptionId],
    }),
    index('payment_reminder_rows_org_reminder_idx').on(t.organizationId, t.reminderId),
  ],
)

/**
 * Send reminder's request keys (idempotency): what a person's request asked for and answered, so
 * a double tap or a retry answers as the first, and the same key for other sales is refused. Kept
 * even when every sale was skipped. Written once, never changed.
 */
export const paymentReminderRequests = pgTable(
  'payment_reminder_requests',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    userId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    requestKey: uuid().notNull(),
    /** The sales asked for, sorted. */
    subscriptionIds: uuid().array().notNull(),
    /** The reminders it recorded or retried. */
    reminderIds: uuid().array().notNull(),
    /** Each skipped sale and why (ids and reasons only). */
    skipped: jsonb().$type<{ subscriptionId: string; reason: string }[]>().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('payment_reminder_requests_key_unique').on(t.organizationId, t.userId, t.requestKey),
    index('payment_reminder_requests_user_idx').on(t.userId),
  ],
)
