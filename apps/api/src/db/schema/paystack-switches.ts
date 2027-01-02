import { PAYSTACK_SWITCH_SCOPES } from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  check,
  foreignKey,
  index,
  pgEnum,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { users } from './auth'
import { entities, organizations } from './organization'

// Turning Paystack off from Vento Real Estate's console (three ways to get paid, plan §6 M8, §9a).
// Both tables are changed only by Vento staff through the console (decision 0015); customers read
// them only through the gates (`modules/finance/paystack/stops.ts`) and their Paystack card.
// They stop *new* money only: checkouts, virtual accounts and the buyer's own account on new
// documents. Webhooks, verifying, settling, the sweeps and settlements never read them.

export const paystackSwitchScope = pgEnum('paystack_switch_scope', PAYSTACK_SWITCH_SCOPES)

/**
 * The everyone switches: `all` (every company's Paystack, own and Vento's) and `vento` (Vento's
 * own Paystack only, V4). Append-only (0140's trigger), a chain per scope: each row names the one
 * it follows, and `unique (scope, previous_id)` lets only one row follow another, so two staff
 * changing it at once can't both win. The newest is the row nothing follows. No row: `all` is on,
 * `vento` is off.
 */
export const paystackSwitches = pgTable(
  'paystack_switches',
  {
    id: id(),
    scope: paystackSwitchScope().notNull(),
    isOn: boolean().notNull(),
    /** The row this one follows (null for the scope's first row). */
    previousId: uuid(),
    /** Why, for Vento's activity. Never shown to a customer. */
    reason: text().notNull(),
    /** What companies' Paystack cards say while it is off (staff choose the words). */
    customerMessage: text(),
    changedByUserId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    unique('paystack_switches_scope_id_unique').on(t.scope, t.id),
    unique('paystack_switches_follows_once').on(t.scope, t.previousId).nullsNotDistinct(),
    foreignKey({
      name: 'paystack_switches_previous_fk',
      columns: [t.scope, t.previousId],
      foreignColumns: [t.scope, t.id],
    }),
    check('paystack_switches_reason_length', sql`char_length(${t.reason}) between 3 and 500`),
    check(
      'paystack_switches_off_has_message',
      sql`${t.isOn} or char_length(${t.customerMessage}) between 3 and 200`,
    ),
    check(
      'paystack_switches_message_length',
      sql`${t.customerMessage} is null or char_length(${t.customerMessage}) between 3 and 200`,
    ),
  ],
)

/**
 * One company stopped by Vento staff, whatever Paystack it uses now or later: kept against the
 * company, never the connection, so reconnecting can't get round it. The `organization_overrides`
 * shape: a live row (not cleared) means stopped, at most one per company; starting again clears
 * it, once, with its own reason. No row means not stopped. 0140's trigger refuses deletes and any
 * other change.
 */
export const paystackCompanyStops = pgTable(
  'paystack_company_stops',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    entityId: uuid().notNull(),
    /** Why, for Vento's activity. Never shown to the company. */
    reason: text().notNull(),
    /** What the company's owners are emailed and its Paystack card says. */
    customerMessage: text().notNull(),
    stoppedByUserId: uuid()
      .notNull()
      .references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    clearedAt: timestamptz(),
    clearedByUserId: uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    clearedReason: text(),
    /** What the owners are emailed when it starts again. */
    clearedMessage: text(),
    ...timestamps,
  },
  (t) => [
    unique('paystack_company_stops_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'paystack_company_stops_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }),
    uniqueIndex('paystack_company_stops_live_unique')
      .on(t.organizationId, t.entityId)
      .where(sql`${t.clearedAt} is null`),
    index('paystack_company_stops_history_idx').on(
      t.organizationId,
      t.entityId,
      t.createdAt.desc(),
    ),
    check('paystack_company_stops_reason_length', sql`char_length(${t.reason}) between 3 and 500`),
    check(
      'paystack_company_stops_message_length',
      sql`char_length(${t.customerMessage}) between 3 and 200`,
    ),
    check(
      'paystack_company_stops_cleared_together',
      sql`(${t.clearedAt} is null) = (${t.clearedByUserId} is null)
        and (${t.clearedAt} is null) = (${t.clearedReason} is null)
        and (${t.clearedAt} is null) = (${t.clearedMessage} is null)`,
    ),
    check(
      'paystack_company_stops_cleared_lengths',
      sql`${t.clearedAt} is null or (char_length(${t.clearedReason}) between 3 and 500
        and char_length(${t.clearedMessage}) between 3 and 200)`,
    ),
  ],
)
