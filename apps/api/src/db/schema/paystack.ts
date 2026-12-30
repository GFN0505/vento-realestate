import {
  CONNECTION_STATUSES,
  PAYSTACK_FLAGS,
  PAYSTACK_MODES,
  VIRTUAL_ACCOUNT_FAILURES,
  VIRTUAL_ACCOUNT_STATUSES,
} from '@vento/shared'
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
import { contacts } from './contacts'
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

export const virtualAccountStatus = pgEnum('virtual_account_status', VIRTUAL_ACCOUNT_STATUSES)
export const virtualAccountFailure = pgEnum('virtual_account_failure', VIRTUAL_ACCOUNT_FAILURES)

/**
 * A buyer's dedicated virtual account at Paystack (Finance slice 11 plan §3 "0122"; decision
 * 0088). One current row per buyer per company: pending → active | failed, failed → pending
 * (Try again, or the contact fixed), and any of them → retired when a different Paystack account
 * is approved. The record is the queue (0064): the sweep inserts pending rows for buyers with open
 * naira sales, and the runner claims due rows with a short lease (`lease_token`, `lease_until`)
 * and calls Paystack with nothing held. 0123's triggers keep the flow.
 */
export const virtualAccounts = pgTable(
  'virtual_accounts',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    contactId: uuid().notNull(),
    /** The connection that created it; the runner always calls with the company's live one. */
    connectionId: uuid().notNull(),
    status: virtualAccountStatus().notNull().default('pending'),
    /** Written before the DVA call, so a retry never makes a second customer's account. */
    paystackCustomerCode: text(),
    paystackCustomerId: text(),
    paystackAccountId: text(),
    bankName: text(),
    bankSlug: text(),
    accountName: text(),
    accountNumber: text(),
    failure: virtualAccountFailure(),
    /** Paystack's words for a refusal, cut to 200 characters; shown to Finance only. */
    providerMessage: text(),
    /** Tries that ended in a 5xx or timeout; the eighth fails as `provider_error`. */
    attempts: smallint().notNull().default(0),
    /** 429s in a row, for the doubling wait (reset when a call answers). */
    throttles: smallint().notNull().default(0),
    nextAttemptAt: timestamptz().notNull().defaultNow(),
    /** Who holds the row while Paystack is called, and until when. */
    leaseToken: uuid(),
    leaseUntil: timestamptz(),
    assignedAt: timestamptz(),
    retiredAt: timestamptz(),
    retiredReason: text(),
    ...timestamps,
  },
  (t) => [
    unique('virtual_accounts_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'virtual_accounts_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }),
    foreignKey({
      name: 'virtual_accounts_contact_fk',
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contacts.organizationId, contacts.id],
    }),
    foreignKey({
      name: 'virtual_accounts_connection_fk',
      columns: [t.organizationId, t.entityId, t.connectionId],
      foreignColumns: [
        paystackConnections.organizationId,
        paystackConnections.entityId,
        paystackConnections.id,
      ],
    }),
    uniqueIndex('virtual_accounts_current_unique')
      .on(t.organizationId, t.entityId, t.contactId)
      .where(sql`${t.status} in ('pending', 'active', 'failed')`),
    uniqueIndex('virtual_accounts_number_unique')
      .on(t.organizationId, t.entityId, t.accountNumber)
      .where(sql`${t.status} = 'active'`),
    // Two buyers sharing an email come back as one Paystack customer: the second fails (0088).
    uniqueIndex('virtual_accounts_customer_unique')
      .on(t.organizationId, t.entityId, t.paystackCustomerCode)
      .where(sql`${t.status} <> 'retired' and ${t.paystackCustomerCode} is not null`),
    // The runner's due rows, per company (claimed with the company's lock held).
    index('virtual_accounts_due_idx')
      .on(t.organizationId, t.entityId, t.nextAttemptAt)
      .where(sql`${t.status} = 'pending'`),
    index('virtual_accounts_status_idx').on(t.organizationId, t.entityId, t.status),
    index('virtual_accounts_contact_idx').on(t.organizationId, t.contactId),
    index('virtual_accounts_connection_idx').on(t.organizationId, t.connectionId),
    check(
      'virtual_accounts_active_fields',
      sql`${t.status} <> 'active' or (${t.accountNumber} ~ '^[0-9]{10}$'
        and ${t.bankName} is not null and ${t.accountName} is not null
        and ${t.paystackAccountId} is not null and ${t.assignedAt} is not null)`,
    ),
    check(
      'virtual_accounts_failed_fields',
      sql`${t.status} <> 'failed' or ${t.failure} is not null`,
    ),
    check(
      'virtual_accounts_retired_fields',
      sql`${t.status} <> 'retired' or (${t.retiredAt} is not null
        and ${t.retiredReason} in ('account_changed', 'no_open_sale'))`,
    ),
    check('virtual_accounts_attempts', sql`${t.attempts} between 0 and 8`),
    check('virtual_accounts_throttles', sql`${t.throttles} between 0 and 100`),
    check(
      'virtual_accounts_message_length',
      sql`${t.providerMessage} is null or char_length(${t.providerMessage}) <= 200`,
    ),
    check(
      'virtual_accounts_lease_pair',
      sql`(${t.leaseToken} is null) = (${t.leaseUntil} is null)`,
    ),
  ],
)

/**
 * Who is giving a connection's buyers their accounts, and until when Paystack asked us to wait
 * (Finance slice 11 PR 3; decision 0088). One row per connection, so a new connection starts
 * free of the old one's wait. A run takes the lease with one conditional upsert and renews it at
 * each claim: across processes, one run per company calls Paystack at a time, and a 429 or
 * Paystack being down pauses every run of the company until `paused_until`. Operational state,
 * not a record: rows are overwritten in place.
 */
export const virtualAccountRunners = pgTable(
  'virtual_account_runners',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    connectionId: uuid().notNull(),
    runnerToken: uuid(),
    runnerUntil: timestamptz(),
    pausedUntil: timestamptz(),
    ...timestamps,
  },
  (t) => [
    unique('virtual_account_runners_org_id_unique').on(t.organizationId, t.id),
    unique('virtual_account_runners_connection_unique').on(t.organizationId, t.connectionId),
    foreignKey({
      name: 'virtual_account_runners_connection_fk',
      columns: [t.organizationId, t.entityId, t.connectionId],
      foreignColumns: [
        paystackConnections.organizationId,
        paystackConnections.entityId,
        paystackConnections.id,
      ],
    }),
    index('virtual_account_runners_entity_idx').on(t.organizationId, t.entityId),
    check(
      'virtual_account_runners_lease_pair',
      sql`(${t.runnerToken} is null) = (${t.runnerUntil} is null)`,
    ),
  ],
)
