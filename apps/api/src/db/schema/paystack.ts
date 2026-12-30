import { CONNECTION_STATUSES, PAYSTACK_FLAGS, PAYSTACK_MODES } from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  char,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { approvalRequests } from './approvals'
import { users } from './auth'
import { entities, organizations } from './organization'
import { bytea, organizationDataKeys } from './pii'
import { collectionAccountKind, collectionAccounts } from './receipts'

// Paystack connections and the events Paystack sends (Finance slice 11 plan §3; decisions 0061,
// 0087). One company's Paystack account: its secret key sealed in the integration-secrets store
// (pii/integration-secrets.ts), never in plain text, a log or an approval; what the test found;
// the gateway account receipts will land in. pending → live → replaced | disconnected, or
// pending → cancelled (the key wiped). 0121's triggers keep the flow and the events append-only.

export const paystackConnectionStatus = pgEnum('paystack_connection_status', CONNECTION_STATUSES)
export const paystackMode = pgEnum('paystack_mode', PAYSTACK_MODES)
export const paystackFlag = pgEnum('paystack_flag', PAYSTACK_FLAGS)
export const PROVIDERS = ['paystack'] as const
export const provider = pgEnum('provider', PROVIDERS)
/** As decision 0064 names them for slice 12's processor; slice 11 only writes `received`. */
export const PROVIDER_EVENT_STATUSES = ['received', 'verified', 'queued', 'failed'] as const
export const providerEventStatus = pgEnum('provider_event_status', PROVIDER_EVENT_STATUSES)

const org = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })
const byUser = () => uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' })

export const paystackConnections = pgTable(
  'paystack_connections',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    status: paystackConnectionStatus().notNull().default('pending'),
    /** From the key's prefix; fixed. */
    mode: paystackMode().notNull(),
    /** Sealed with `vento:secret:v1|org|id|secret_key`; null only once cancelled (wiped). */
    secretKeyCiphertext: bytea(),
    secretKeyKeyId: uuid(),
    /** All a screen, approval or audit row shows of the key. */
    secretKeyLast4: char({ length: 4 }).notNull(),
    /** Keyed hash: the same key can't be pending or live on two companies (0087). */
    secretKeyHash: bytea(),
    /** Where Paystack settles: a live NGN bank account of the company (Finance's word). */
    settlementAccountId: uuid().notNull(),
    settlementCurrency: char({ length: 3 }).notNull().default('NGN'),
    /** The company's Paystack balance; set when it goes live, shared on the same account. */
    gatewayAccountId: uuid(),
    gatewayKind: collectionAccountKind().notNull().default('gateway'),
    /** The Paystack account's lineage: the first connection's id (the webhook address). */
    accountRef: uuid().notNull(),
    /** `available` | `unavailable`: whether Paystack offers dedicated virtual accounts. */
    dvaStatus: text().notNull(),
    dvaBankSlug: text(),
    dvaBankName: text(),
    /** Paystack's words when it didn't offer them (cut to 200 characters). */
    dvaUnavailableMessage: text(),
    /** Null on a company's first connection. */
    sameAccount: boolean(),
    buyersExpected: integer().notNull(),
    flag: paystackFlag(),
    flagMessage: text(),
    flaggedAt: timestamptz(),
    approvalRequestId: uuid(),
    requestedByUserId: byUser(),
    requestedAt: timestamptz(),
    approvedAt: timestamptz(),
    endedAt: timestamptz(),
    endedByUserId: byUser(),
    version: integer().notNull().default(1),
    preparedByUserId: byUser().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('paystack_connections_org_id_unique').on(t.organizationId, t.id),
    unique('paystack_connections_org_entity_id_unique').on(t.organizationId, t.entityId, t.id),
    // Lets a stored event name its connection's lineage and mode, checked by the database.
    unique('paystack_connections_event_key_unique').on(
      t.organizationId,
      t.entityId,
      t.id,
      t.accountRef,
      t.mode,
    ),
    foreignKey({
      name: 'paystack_connections_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }),
    foreignKey({
      name: 'paystack_connections_settlement_fk',
      columns: [t.organizationId, t.entityId, t.settlementAccountId, t.settlementCurrency],
      foreignColumns: [
        collectionAccounts.organizationId,
        collectionAccounts.entityId,
        collectionAccounts.id,
        collectionAccounts.currency,
      ],
    }),
    foreignKey({
      name: 'paystack_connections_gateway_fk',
      columns: [t.organizationId, t.entityId, t.gatewayAccountId, t.gatewayKind],
      foreignColumns: [
        collectionAccounts.organizationId,
        collectionAccounts.entityId,
        collectionAccounts.id,
        collectionAccounts.kind,
      ],
    }),
    foreignKey({
      name: 'paystack_connections_key_fk',
      columns: [t.organizationId, t.secretKeyKeyId],
      foreignColumns: [organizationDataKeys.organizationId, organizationDataKeys.id],
    }),
    foreignKey({
      name: 'paystack_connections_request_fk',
      columns: [t.organizationId, t.approvalRequestId],
      foreignColumns: [approvalRequests.organizationId, approvalRequests.id],
    }),
    uniqueIndex('paystack_connections_live_unique')
      .on(t.organizationId, t.entityId)
      .where(sql`${t.status} = 'live'`),
    uniqueIndex('paystack_connections_pending_unique')
      .on(t.organizationId, t.entityId)
      .where(sql`${t.status} = 'pending'`),
    uniqueIndex('paystack_connections_key_unique')
      .on(t.organizationId, t.secretKeyHash)
      .where(sql`${t.status} in ('pending', 'live')`),
    uniqueIndex('paystack_connections_gateway_live_unique')
      .on(t.gatewayAccountId)
      .where(sql`${t.status} = 'live'`),
    // The webhook finds a lineage's keys by its address alone, before any organization is known;
    // account_ref is a connection's uuid, so it is unique across organizations.
    index('paystack_connections_lineage_idx').on(t.accountRef, t.createdAt.desc()),
    index('paystack_connections_latest_idx').on(t.organizationId, t.entityId, t.createdAt.desc()),
    // The 24-hour sweep of rows the sheet held but never sent (plan §5 "Sweep").
    index('paystack_connections_unsent_idx')
      .on(t.createdAt)
      .where(sql`${t.status} = 'pending' and ${t.approvalRequestId} is null`),
    index('paystack_connections_settlement_idx').on(t.organizationId, t.settlementAccountId),
    index('paystack_connections_gateway_idx').on(t.organizationId, t.gatewayAccountId),
    index('paystack_connections_key_id_idx').on(t.organizationId, t.secretKeyKeyId),
    index('paystack_connections_request_idx').on(t.organizationId, t.approvalRequestId),
    index('paystack_connections_requested_by_idx').on(t.requestedByUserId),
    index('paystack_connections_ended_by_idx').on(t.endedByUserId),
    index('paystack_connections_prepared_by_idx').on(t.preparedByUserId),
    check('paystack_connections_settlement_ngn', sql`${t.settlementCurrency} = 'NGN'`),
    check('paystack_connections_gateway_kind', sql`${t.gatewayKind} = 'gateway'`),
    check('paystack_connections_last4', sql`${t.secretKeyLast4} ~ '^[A-Za-z0-9]{4}$'`),
    // The sealed key is whole or wiped, and wiped exactly when cancelled (decision 0087).
    check(
      'paystack_connections_sealed_key',
      sql`(${t.secretKeyCiphertext} is null) = (${t.secretKeyKeyId} is null)
        and (${t.secretKeyCiphertext} is null) = (${t.secretKeyHash} is null)
        and (${t.secretKeyCiphertext} is null) = (${t.status} = 'cancelled')`,
    ),
    check(
      'paystack_connections_live_fields',
      sql`(${t.status} <> 'live' or (${t.gatewayAccountId} is not null and ${t.approvedAt} is not null))
        and (${t.status} not in ('replaced', 'disconnected') or ${t.endedAt} is not null)`,
    ),
    check(
      'paystack_connections_dva',
      sql`${t.dvaStatus} in ('available', 'unavailable')
        and (${t.dvaStatus} <> 'available' or ${t.dvaBankSlug} is not null)
        and (${t.dvaUnavailableMessage} is null or char_length(${t.dvaUnavailableMessage}) <= 200)`,
    ),
    check(
      'paystack_connections_flag_pair',
      sql`(${t.flag} is null) = (${t.flaggedAt} is null)
        and (${t.flagMessage} is null or char_length(${t.flagMessage}) <= 200)`,
    ),
    check('paystack_connections_buyers_expected', sql`${t.buyersExpected} >= 0`),
    check('paystack_connections_version_positive', sql`${t.version} >= 1`),
  ],
)

/**
 * A verified webhook body as Paystack sent it (plan §5 "Webhook"), less any NUL character
 * (Postgres jsonb can't hold one). Slice 11 stores; slice 12 processes from the oldest. Unique on
 * provider, event and reference per Paystack account and mode, so a retry is a no-op while test
 * and live events (or two accounts' events) of one company never dedupe each other. Never
 * logged: it holds buyers' names and emails, which the NDPA scrub can remove (0121).
 */
export const providerEvents = pgTable(
  'provider_events',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    connectionId: uuid().notNull(),
    provider: provider().notNull(),
    event: text().notNull(),
    reference: text().notNull(),
    /** The lineage (Paystack account) of the connection whose key matched. */
    accountRef: uuid().notNull(),
    /** The mode of the key whose signature matched. */
    mode: paystackMode().notNull(),
    payload: jsonb().notNull(),
    /** When the buyer's personal fields were removed from `payload` (NDPA; 0121's scrub). */
    personalDataScrubbedAt: timestamptz(),
    receivedAt: timestamptz().notNull().defaultNow(),
    status: providerEventStatus().notNull().default('received'),
    attempts: smallint().notNull().default(0),
    nextAttemptAt: timestamptz(),
    processedAt: timestamptz(),
    error: text(),
    ...timestamps,
  },
  (t) => [
    unique('provider_events_org_id_unique').on(t.organizationId, t.id),
    unique('provider_events_reference_unique').on(
      t.organizationId,
      t.entityId,
      t.provider,
      t.accountRef,
      t.mode,
      t.event,
      t.reference,
    ),
    foreignKey({
      name: 'provider_events_connection_fk',
      columns: [t.organizationId, t.entityId, t.connectionId, t.accountRef, t.mode],
      foreignColumns: [
        paystackConnections.organizationId,
        paystackConnections.entityId,
        paystackConnections.id,
        paystackConnections.accountRef,
        paystackConnections.mode,
      ],
    }),
    // Slice 12's sweep, across organizations (0064).
    index('provider_events_due_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.status} in ('received', 'failed')`),
    // The card's "Last event 2 min ago".
    index('provider_events_last_idx').on(t.organizationId, t.connectionId, t.receivedAt.desc()),
    check('provider_events_event_length', sql`char_length(${t.event}) between 1 and 80`),
    check('provider_events_reference_length', sql`char_length(${t.reference}) between 1 and 200`),
    check('provider_events_attempts', sql`${t.attempts} between 0 and 20`),
    check(
      'provider_events_error_length',
      sql`${t.error} is null or char_length(${t.error}) <= 500`,
    ),
  ],
)
