import {
  CHECKOUT_STATUSES,
  CONNECTION_STATUSES,
  PAYSTACK_FLAGS,
  PAYSTACK_MODES,
  PAYSTACK_TRANSACTION_OUTCOMES,
  SETTLEMENT_CHECKS,
  UNMATCHED_REASONS,
  UNMATCHED_SOURCES,
  UNMATCHED_STATUSES,
  VIRTUAL_ACCOUNT_FAILURES,
  VIRTUAL_ACCOUNT_STATUSES,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  type PgTableExtraConfigValue,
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
import { collectionAccountKind } from './collection-account-kind'
import { contacts } from './contacts'
import { journalDrafts } from './journal-drafts'
import { entities, organizations } from './organization'
import { bytea, organizationDataKeys } from './pii'
import { collectionAccounts, receipts } from './receipts'
import { subscriptions } from './subscriptions'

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
/**
 * As decision 0064 names them; slice 11 only writes `received`. Slice 12 adds `ignored`: an event
 * Vento Real Estate doesn't act on (not a charge, a test payment in production, abandoned).
 */
export const PROVIDER_EVENT_STATUSES = [
  'received',
  'verified',
  'queued',
  'failed',
  'ignored',
] as const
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
    /**
     * Finance slice 12 PR 2: when Finance last asked Paystack to requery the account (Check for a
     * missed transfer). Paystack allows it once every 10 minutes; the conditional update is the lock.
     */
    requeriedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    unique('virtual_accounts_org_id_unique').on(t.organizationId, t.id),
    // Finance slice 12: a Paystack transaction names the account it came through.
    unique('virtual_accounts_org_entity_id_unique').on(t.organizationId, t.entityId, t.id),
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

export const paystackTransactionOutcome = pgEnum(
  'paystack_transaction_outcome',
  PAYSTACK_TRANSACTION_OUTCOMES,
)
export const unmatchedSource = pgEnum('unmatched_source', UNMATCHED_SOURCES)
export const unmatchedStatus = pgEnum('unmatched_status', UNMATCHED_STATUSES)
export const unmatchedReason = pgEnum('unmatched_reason', UNMATCHED_REASONS)

const money = () => numeric({ precision: 14, scale: 2 })

export const checkoutStatus = pgEnum('checkout_status', CHECKOUT_STATUSES)

/**
 * A sale's card payment link (Finance slice 12 plan §3 "0126"; decision 0090): one per sale,
 * opened by a 128-bit token. The table keeps the token's SHA-256 (the public lookup) and a copy
 * sealed under the organization's data key (field `payment_link`), so staff and documents can
 * print the address again; the token itself is never logged or audited (0044's model). Made the
 * first time a document or the sale page needs it. 0127 keeps it: only rotation re-seals it.
 */
export const paymentLinks = pgTable(
  'payment_links',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    subscriptionId: uuid().notNull(),
    tokenHash: bytea().notNull(),
    tokenCiphertext: bytea().notNull(),
    tokenKeyId: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('payment_links_org_id_unique').on(t.organizationId, t.id),
    // A checkout names its link with the link's sale, so the two can't disagree.
    unique('payment_links_org_id_sale_unique').on(t.organizationId, t.id, t.subscriptionId),
    unique('payment_links_sale_unique').on(t.organizationId, t.subscriptionId),
    // Shown bank details (0137) name their link with its company, so the two can't disagree.
    unique('payment_links_org_id_entity_unique').on(t.organizationId, t.id, t.entityId),
    uniqueIndex('payment_links_token_hash_unique').on(t.tokenHash),
    foreignKey({
      name: 'payment_links_sale_fk',
      columns: [t.organizationId, t.subscriptionId, t.entityId],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.entityId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'payment_links_key_fk',
      columns: [t.organizationId, t.tokenKeyId],
      foreignColumns: [organizationDataKeys.organizationId, organizationDataKeys.id],
    }).onDelete('restrict'),
    index('payment_links_key_idx').on(t.tokenKeyId),
    check('payment_links_hash_length', sql`octet_length(${t.tokenHash}) = 32`),
  ],
)

/**
 * Shown bank details (three ways to get paid, plan §3 rule 8, §6 M1; decision 0091): each set of
 * the company's bank accounts a payment page showed for one link, kept as shown, with when it was
 * first shown. Opening the page adds a row only when the set is new (unique on its hash), so a
 * buyer's "I've sent it" (B3) can name the exact details they saw, and the page can say when they
 * changed. Append-only (0137's trigger): never updated or removed.
 */
export const paymentPageAccounts = pgTable(
  'payment_page_accounts',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    linkId: uuid().notNull(),
    /** `{ currency, accounts: [{ bankName, accountName, accountNumber }] }`, in the page's order. */
    accounts: jsonb().notNull(),
    /** SHA-256 (hex) of the set's canonical form (`shownAccountsHash`). */
    accountsHash: text().notNull(),
    firstShownAt: timestamptz().defaultNow().notNull(),
    ...timestamps,
  },
  (t) => [
    unique('payment_page_accounts_org_id_unique').on(t.organizationId, t.id),
    unique('payment_page_accounts_set_unique').on(t.organizationId, t.linkId, t.accountsHash),
    // Transfer notices (0138) name the set with its link, so the two can't disagree.
    unique('payment_page_accounts_org_id_link_unique').on(t.organizationId, t.id, t.linkId),
    foreignKey({
      name: 'payment_page_accounts_link_fk',
      columns: [t.organizationId, t.linkId, t.entityId],
      foreignColumns: [paymentLinks.organizationId, paymentLinks.id, paymentLinks.entityId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'payment_page_accounts_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }).onDelete('restrict'),
    check('payment_page_accounts_hash_shape', sql`${t.accountsHash} ~ '^[0-9a-f]{64}$'`),
    check(
      'payment_page_accounts_accounts_shape',
      sql`jsonb_typeof(${t.accounts} -> 'accounts') = 'array'
        and jsonb_array_length(${t.accounts} -> 'accounts') > 0`,
    ),
  ],
)

/**
 * One click on Pay from a link (Finance slice 12 plan §3 "0126"; decision 0090): the amount, our
 * own reference `vnt-<id>` sent to Paystack's Initialize, the connection it was started on and
 * when the sweep checks it next. The record is the queue (0064): open → paid | expired | failed.
 * A payment Paystack confirms settles through `settleReference`, found by this reference.
 */
export const paystackCheckouts = pgTable(
  'paystack_checkouts',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    subscriptionId: uuid().notNull(),
    linkId: uuid().notNull(),
    connectionId: uuid().notNull(),
    accountRef: uuid().notNull(),
    mode: paystackMode().notNull(),
    /** `vnt-<id>`: Initialize's charset is `-`, `.`, `=`, letters and digits. */
    reference: text().notNull(),
    amount: money().notNull(),
    currency: char({ length: 3 }).notNull().default('NGN'),
    status: checkoutStatus().notNull().default('open'),
    /** Checks the sweep has made (each claim adds one before Paystack is asked). */
    attempts: smallint().notNull().default(0),
    /** When the sweep checks it next (2, 10 and 60 minutes, then 24 hours); null once final. */
    nextCheckAt: timestamptz(),
    expiresAt: timestamptz().notNull(),
    /** Paystack's words when Initialize refused, cut to 200 characters (never logged). */
    providerMessage: text(),
    ...timestamps,
  },
  (t) => [
    unique('paystack_checkouts_org_id_unique').on(t.organizationId, t.id),
    unique('paystack_checkouts_org_entity_id_unique').on(t.organizationId, t.entityId, t.id),
    unique('paystack_checkouts_reference_unique').on(
      t.organizationId,
      t.entityId,
      t.accountRef,
      t.mode,
      t.reference,
    ),
    foreignKey({
      name: 'paystack_checkouts_link_fk',
      columns: [t.organizationId, t.linkId, t.subscriptionId],
      foreignColumns: [paymentLinks.organizationId, paymentLinks.id, paymentLinks.subscriptionId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'paystack_checkouts_sale_fk',
      columns: [t.organizationId, t.subscriptionId, t.entityId],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.entityId],
    }).onDelete('restrict'),
    foreignKey({
      name: 'paystack_checkouts_connection_fk',
      columns: [t.organizationId, t.entityId, t.connectionId, t.accountRef, t.mode],
      foreignColumns: [
        paystackConnections.organizationId,
        paystackConnections.entityId,
        paystackConnections.id,
        paystackConnections.accountRef,
        paystackConnections.mode,
      ],
    }).onDelete('restrict'),
    // The sweep, across organizations: open checkouts by when they are due.
    index('paystack_checkouts_due_idx').on(t.nextCheckAt).where(sql`${t.status} = 'open'`),
    index('paystack_checkouts_sale_idx').on(t.organizationId, t.subscriptionId, t.createdAt.desc()),
    index('paystack_checkouts_link_idx').on(t.organizationId, t.linkId),
    index('paystack_checkouts_connection_idx').on(t.organizationId, t.connectionId),
    check('paystack_checkouts_currency', sql`${t.currency} = 'NGN'`),
    // Paystack's NGN floor (₦50.00); the page's own least is ₦100.00, or less when less is left.
    check('paystack_checkouts_amount_minimum', sql`${t.amount} >= 50`),
    check('paystack_checkouts_attempts', sql`${t.attempts} between 0 and 10`),
    check('paystack_checkouts_reference_ours', sql`${t.reference} = 'vnt-' || ${t.id}::text`),
    check(
      'paystack_checkouts_message_length',
      sql`${t.providerMessage} is null or char_length(${t.providerMessage}) <= 200`,
    ),
    check(
      'paystack_checkouts_open_due',
      sql`(${t.status} = 'open') = (${t.nextCheckAt} is not null)`,
    ),
  ],
)

/**
 * One verified Paystack transaction (Finance slice 12 plan §3 "0124"; decision 0089): what
 * Paystack says happened, written once by `settleReference` in the transaction that receipts or
 * queues it. Unique on the Paystack account (lineage), mode and reference, so a reference settles
 * once whoever asks (the webhook, the pay page, the sweeps, Requery). Append-only (0125); slice 13
 * adds the settlement it was paid out in.
 */
export const paystackTransactions = pgTable(
  'paystack_transactions',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    /** The connection whose key verified it (the lineage's live one, else its newest). */
    connectionId: uuid().notNull(),
    accountRef: uuid().notNull(),
    mode: paystackMode().notNull(),
    reference: text().notNull(),
    /** Paystack's id (an unsigned 64-bit integer, kept as text). */
    paystackId: text(),
    channel: text().notNull(),
    /** What the buyer is credited: what they meant to pay (owner Q1). */
    amount: money().notNull(),
    /** What Paystack took (its `amount`): above `amount` when charges were passed on (Q1). */
    chargedAmount: money().notNull(),
    /** Paystack's `requested_amount` as it came, null when absent: kept even when not credited. */
    askedAmount: money(),
    fees: money(),
    currency: char({ length: 3 }).notNull(),
    paidAt: timestamptz().notNull(),
    /** The Lagos day of `paid_at`. */
    receivedOn: date({ mode: 'string' }).notNull(),
    customerCode: text(),
    receiverAccountNumber: text(),
    virtualAccountId: uuid(),
    /** The checkout a card payment link started (0126), when it came through one. */
    checkoutId: uuid(),
    gatewayAccountId: uuid().notNull(),
    gatewayKind: collectionAccountKind().notNull().default('gateway'),
    outcome: paystackTransactionOutcome().notNull(),
    verifiedAt: timestamptz().notNull().defaultNow(),
    /**
     * Finance slice 13 (0128, decision 0092): the Paystack settlement that paid it out, set once
     * when the settlement is stored (0129 keeps it). `fees` may be filled then too, once, when
     * Verify gave none.
     */
    settlementId: uuid(),
    ...timestamps,
  },
  (t) => [
    unique('paystack_transactions_org_id_unique').on(t.organizationId, t.id),
    unique('paystack_transactions_org_entity_id_unique').on(t.organizationId, t.entityId, t.id),
    // Receipts point here with their account: a Paystack receipt lands in its own gateway only.
    unique('paystack_transactions_receipt_key_unique').on(
      t.organizationId,
      t.entityId,
      t.id,
      t.gatewayAccountId,
    ),
    // The queue points here with the outcome: only a queued transaction has a queue row.
    unique('paystack_transactions_outcome_key_unique').on(
      t.organizationId,
      t.entityId,
      t.id,
      t.outcome,
    ),
    // The idempotency key (decision 0089).
    unique('paystack_transactions_reference_unique').on(
      t.organizationId,
      t.entityId,
      t.accountRef,
      t.mode,
      t.reference,
    ),
    foreignKey({
      name: 'paystack_transactions_connection_fk',
      columns: [t.organizationId, t.entityId, t.connectionId, t.accountRef, t.mode],
      foreignColumns: [
        paystackConnections.organizationId,
        paystackConnections.entityId,
        paystackConnections.id,
        paystackConnections.accountRef,
        paystackConnections.mode,
      ],
    }),
    foreignKey({
      name: 'paystack_transactions_gateway_fk',
      columns: [t.organizationId, t.entityId, t.gatewayAccountId, t.gatewayKind],
      foreignColumns: [
        collectionAccounts.organizationId,
        collectionAccounts.entityId,
        collectionAccounts.id,
        collectionAccounts.kind,
      ],
    }),
    foreignKey({
      name: 'paystack_transactions_virtual_account_fk',
      columns: [t.organizationId, t.entityId, t.virtualAccountId],
      foreignColumns: [
        virtualAccounts.organizationId,
        virtualAccounts.entityId,
        virtualAccounts.id,
      ],
    }),
    // Slice 12 PR 2 (0126): the checkout a card payment came through, in the same company.
    foreignKey({
      name: 'paystack_transactions_checkout_fk',
      columns: [t.organizationId, t.entityId, t.checkoutId],
      foreignColumns: [
        paystackCheckouts.organizationId,
        paystackCheckouts.entityId,
        paystackCheckouts.id,
      ],
    }),
    // The card's "Last receipt", and slice 13's settlement match.
    index('paystack_transactions_paid_idx').on(t.organizationId, t.entityId, t.paidAt.desc()),
    uniqueIndex('paystack_transactions_checkout_unique')
      .on(t.organizationId, t.checkoutId)
      .where(sql`${t.checkoutId} is not null`),
    index('paystack_transactions_connection_idx').on(t.organizationId, t.connectionId),
    index('paystack_transactions_gateway_idx').on(t.organizationId, t.gatewayAccountId),
    index('paystack_transactions_virtual_account_idx')
      .on(t.organizationId, t.virtualAccountId)
      .where(sql`${t.virtualAccountId} is not null`),
    // Slice 13: a settlement's payments, and the clearing check's unsettled ones per gateway.
    foreignKey({
      name: 'paystack_transactions_settlement_fk',
      columns: [t.organizationId, t.entityId, t.settlementId],
      foreignColumns: [
        paystackSettlements.organizationId,
        paystackSettlements.entityId,
        paystackSettlements.id,
      ],
    }),
    index('paystack_transactions_settlement_idx')
      .on(t.organizationId, t.settlementId)
      .where(sql`${t.settlementId} is not null`),
    index('paystack_transactions_unsettled_idx')
      .on(t.organizationId, t.entityId, t.gatewayAccountId, t.paidAt)
      .where(sql`${t.settlementId} is null`),
    check('paystack_transactions_amount_positive', sql`${t.amount} > 0`),
    check('paystack_transactions_credited_within_charged', sql`${t.amount} <= ${t.chargedAmount}`),
    check(
      'paystack_transactions_asked_positive',
      sql`${t.askedAmount} is null or ${t.askedAmount} > 0`,
    ),
    check('paystack_transactions_fees', sql`${t.fees} is null or ${t.fees} >= 0`),
    check('paystack_transactions_currency', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check('paystack_transactions_gateway_kind', sql`${t.gatewayKind} = 'gateway'`),
    check(
      'paystack_transactions_reference_length',
      sql`char_length(${t.reference}) between 1 and 200`,
    ),
    check('paystack_transactions_channel_length', sql`char_length(${t.channel}) between 1 and 40`),
    check(
      'paystack_transactions_receipted_ngn',
      sql`${t.outcome} <> 'receipted' or ${t.currency} = 'NGN'`,
    ),
  ],
)

/**
 * Unmatched money in (Finance slice 12 plan §3; decision 0089; spec "Into the queue, never
 * guessed"): Paystack money Vento Real Estate can't place for certain, with its reason, the payer
 * and narration Paystack gave (for matching; the NDPA scrub removes them) and the buyer or sale
 * when known. One per queued transaction. `open` in slice 12; slice 13 resolves it.
 *
 * Finance slice 13 (decision 0093): open → resolved (Match and issue receipt, the receipt named
 * both ways by composite keys) → open again when that receipt is reversed; open → dismissed
 * (foreign money closed as refunded in Paystack). Leave for later only adds a note. Owner, 31 Dec
 * 2026: reversing a receipt Paystack made puts its money back here as a new row naming that
 * receipt (`reversed_receipt_id`, reason `receipt_reversed`), on the same, receipted transaction;
 * 0131's unmatched_money_kept holds every move.
 */
export const unmatchedMoney = pgTable(
  'unmatched_money',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    source: unmatchedSource().notNull().default('paystack'),
    paystackTransactionId: uuid().notNull(),
    transactionOutcome: paystackTransactionOutcome().notNull().default('queued'),
    amount: money().notNull(),
    currency: char({ length: 3 }).notNull(),
    receivedOn: date({ mode: 'string' }).notNull(),
    reason: unmatchedReason().notNull(),
    contactId: uuid(),
    subscriptionId: uuid(),
    payer: text(),
    narration: text(),
    status: unmatchedStatus().notNull().default('open'),
    personalDataScrubbedAt: timestamptz(),
    // Finance slice 13 (0130): the receipt reversed to make this row (owner, 31 Dec 2026).
    reversedReceiptId: uuid(),
    // Match and issue receipt: the receipt, who matched it and when (cleared by its reversal).
    resolvedReceiptId: uuid(),
    resolvedByUserId: byUser(),
    resolvedAt: timestamptz(),
    // The allocation's digest it was matched with: the same submit again answers that receipt.
    resolvedDigest: text(),
    // Leave for later: the latest note on an open row.
    leftNote: text(),
    leftByUserId: byUser(),
    leftAt: timestamptz(),
    // Close · refunded in Paystack (foreign money only).
    closedNote: text(),
    closedByUserId: byUser(),
    closedAt: timestamptz(),
    // Finance slice 14 (0134; decision 0095): cleared by a posted journal (Not buyer money), who
    // sent it and when; cleared again by that journal's reversal.
    clearedDraftId: uuid(),
    clearedByUserId: byUser(),
    clearedAt: timestamptz(),
    ...timestamps,
  },
  // Annotated: it and receipts name each other (decision 0093), which TypeScript can't infer.
  (t): PgTableExtraConfigValue[] => [
    unique('unmatched_money_org_id_unique').on(t.organizationId, t.id),
    // A clearing journal names its row with the row's company (slice 14).
    unique('unmatched_money_org_entity_id_unique').on(t.organizationId, t.entityId, t.id),
    foreignKey({
      name: 'unmatched_money_cleared_draft_fk',
      columns: [t.organizationId, t.entityId, t.clearedDraftId],
      foreignColumns: [journalDrafts.organizationId, journalDrafts.entityId, journalDrafts.id],
    }),
    index('unmatched_money_cleared_draft_idx')
      .on(t.organizationId, t.clearedDraftId)
      .where(sql`${t.clearedDraftId} is not null`),
    index('unmatched_money_cleared_by_idx')
      .on(t.clearedByUserId)
      .where(sql`${t.clearedByUserId} is not null`),
    // One queue row per queued transaction; a receipted one gets a row per reversed receipt.
    uniqueIndex('unmatched_money_queued_transaction_unique')
      .on(t.paystackTransactionId)
      .where(sql`${t.reversedReceiptId} is null`),
    unique('unmatched_money_reversed_receipt_unique').on(t.organizationId, t.reversedReceiptId),
    // A matched receipt names its row with the row's own transaction.
    unique('unmatched_money_org_entity_id_transaction_unique').on(
      t.organizationId,
      t.entityId,
      t.id,
      t.paystackTransactionId,
    ),
    // The resolved receipt points back at this row.
    foreignKey({
      name: 'unmatched_money_resolved_receipt_fk',
      columns: [t.organizationId, t.entityId, t.resolvedReceiptId, t.id],
      foreignColumns: [
        receipts.organizationId,
        receipts.entityId,
        receipts.id,
        receipts.unmatchedMoneyId,
      ],
    }),
    // The reversed receipt came from this row's transaction.
    foreignKey({
      name: 'unmatched_money_reversed_receipt_fk',
      columns: [t.organizationId, t.entityId, t.reversedReceiptId, t.paystackTransactionId],
      foreignColumns: [
        receipts.organizationId,
        receipts.entityId,
        receipts.id,
        receipts.paystackTransactionId,
      ],
    }),
    foreignKey({
      name: 'unmatched_money_transaction_fk',
      columns: [t.organizationId, t.entityId, t.paystackTransactionId, t.transactionOutcome],
      foreignColumns: [
        paystackTransactions.organizationId,
        paystackTransactions.entityId,
        paystackTransactions.id,
        paystackTransactions.outcome,
      ],
    }),
    foreignKey({
      name: 'unmatched_money_contact_fk',
      columns: [t.organizationId, t.contactId],
      foreignColumns: [contacts.organizationId, contacts.id],
    }),
    foreignKey({
      name: 'unmatched_money_subscription_fk',
      columns: [t.organizationId, t.subscriptionId, t.entityId],
      foreignColumns: [subscriptions.organizationId, subscriptions.id, subscriptions.entityId],
    }),
    // The list, oldest first, per company.
    index('unmatched_money_list_idx').on(t.organizationId, t.entityId, t.status, t.receivedOn),
    index('unmatched_money_contact_idx')
      .on(t.organizationId, t.contactId)
      .where(sql`${t.contactId} is not null`),
    index('unmatched_money_subscription_idx')
      .on(t.organizationId, t.subscriptionId)
      .where(sql`${t.subscriptionId} is not null`),
    // A queued transaction's own row, or a receipted one's reversed receipt (owner, 31 Dec 2026).
    check(
      'unmatched_money_outcome',
      sql`(${t.reversedReceiptId} is null) = (${t.transactionOutcome} = 'queued')`,
    ),
    check('unmatched_money_amount_positive', sql`${t.amount} > 0`),
    check('unmatched_money_currency', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    // Finance slice 13 (decision 0093): what each status carries.
    check(
      'unmatched_money_status',
      // Compared as text: 0134 adds `cleared` in the transaction that re-creates this check.
      sql`case ${t.status}::text
        when 'open' then num_nonnulls(${t.resolvedReceiptId}, ${t.resolvedByUserId}, ${t.resolvedAt},
          ${t.resolvedDigest}, ${t.closedNote}, ${t.closedByUserId}, ${t.closedAt},
          ${t.clearedDraftId}, ${t.clearedByUserId}, ${t.clearedAt}) = 0
        when 'resolved' then num_nonnulls(${t.resolvedReceiptId}, ${t.resolvedByUserId}, ${t.resolvedAt},
          ${t.resolvedDigest}) = 4
          and num_nonnulls(${t.closedNote}, ${t.closedByUserId}, ${t.closedAt},
            ${t.clearedDraftId}, ${t.clearedByUserId}, ${t.clearedAt}) = 0
        when 'dismissed' then num_nonnulls(${t.closedNote}, ${t.closedByUserId}, ${t.closedAt}) = 3
          and num_nonnulls(${t.resolvedReceiptId}, ${t.resolvedByUserId}, ${t.resolvedAt},
            ${t.resolvedDigest}, ${t.clearedDraftId}, ${t.clearedByUserId}, ${t.clearedAt}) = 0
          and ${t.currency} <> 'NGN'
        when 'cleared' then num_nonnulls(${t.clearedDraftId}, ${t.clearedByUserId}, ${t.clearedAt}) = 3
          and num_nonnulls(${t.resolvedReceiptId}, ${t.resolvedByUserId}, ${t.resolvedAt},
            ${t.resolvedDigest}, ${t.closedNote}, ${t.closedByUserId}, ${t.closedAt}) = 0
          and ${t.currency} = 'NGN'
        else false end`,
    ),
    check(
      'unmatched_money_left_together',
      sql`num_nonnulls(${t.leftNote}, ${t.leftByUserId}, ${t.leftAt}) in (0, 3)`,
    ),
    check(
      'unmatched_money_notes_length',
      sql`(${t.leftNote} is null or char_length(${t.leftNote}) between 5 and 500)
        and (${t.closedNote} is null or char_length(${t.closedNote}) between 5 and 500)`,
    ),
    index('unmatched_money_resolved_receipt_idx')
      .on(t.organizationId, t.resolvedReceiptId)
      .where(sql`${t.resolvedReceiptId} is not null`),
    check(
      'unmatched_money_payer_length',
      sql`${t.payer} is null or char_length(${t.payer}) between 1 and 120`,
    ),
    check(
      'unmatched_money_narration_length',
      sql`${t.narration} is null or char_length(${t.narration}) between 1 and 200`,
    ),
  ],
)

export const paystackSettlementCheck = pgEnum('paystack_settlement_check', SETTLEMENT_CHECKS)

/**
 * One Paystack settlement of one Paystack account (lineage) and mode (Finance slice 13 plan §3
 * "0128"; decision 0092): what Paystack says it paid, the day, the bank account it reached (the
 * connection's *Settles to* when read: Paystack offers no endpoint for it), what Vento expected
 * from its own transactions, and the check. `success` settlements only. Append-only (0129): only
 * **Mark explained** may be added, once. Posted Dr the bank's child / Cr the gateway's 1180 child
 * at what Paystack paid, never plugged.
 */
export const paystackSettlements = pgTable(
  'paystack_settlements',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    /** The connection whose key read it. */
    connectionId: uuid().notNull(),
    accountRef: uuid().notNull(),
    mode: paystackMode().notNull(),
    /** Paystack's id (an integer, kept as text). */
    paystackId: text().notNull(),
    currency: char({ length: 3 }).notNull(),
    totalProcessed: money().notNull(),
    totalFees: money().notNull(),
    totalAmount: money().notNull(),
    /** What Paystack paid (its `effective_amount`): what posts. */
    effectiveAmount: money().notNull(),
    deductions: money(),
    /** The Lagos day of Paystack's `settlement_date`. */
    settledOn: date({ mode: 'string' }).notNull(),
    bankAccountId: uuid().notNull(),
    bankKind: collectionAccountKind().notNull().default('bank'),
    gatewayAccountId: uuid().notNull(),
    gatewayKind: collectionAccountKind().notNull().default('gateway'),
    payments: integer().notNull(),
    /** Σ (charged − fees) of its transactions. */
    expected: money().notNull(),
    /** What Paystack paid (`effective_amount`) less expected: a deduction shows here too. */
    difference: money().notNull().default('0'),
    check: paystackSettlementCheck().notNull(),
    unknownReferences: text().array().notNull().default(sql`'{}'::text[]`),
    explainedNote: text(),
    explainedByUserId: byUser(),
    explainedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    unique('paystack_settlements_org_id_unique').on(t.organizationId, t.id),
    unique('paystack_settlements_org_entity_id_unique').on(t.organizationId, t.entityId, t.id),
    // The idempotency key: one row per Paystack settlement of a lineage and mode.
    unique('paystack_settlements_paystack_unique').on(
      t.organizationId,
      t.entityId,
      t.accountRef,
      t.mode,
      t.paystackId,
    ),
    foreignKey({
      name: 'paystack_settlements_connection_fk',
      columns: [t.organizationId, t.entityId, t.connectionId, t.accountRef, t.mode],
      foreignColumns: [
        paystackConnections.organizationId,
        paystackConnections.entityId,
        paystackConnections.id,
        paystackConnections.accountRef,
        paystackConnections.mode,
      ],
    }),
    foreignKey({
      name: 'paystack_settlements_bank_fk',
      columns: [t.organizationId, t.entityId, t.bankAccountId, t.bankKind],
      foreignColumns: [
        collectionAccounts.organizationId,
        collectionAccounts.entityId,
        collectionAccounts.id,
        collectionAccounts.kind,
      ],
    }),
    foreignKey({
      name: 'paystack_settlements_gateway_fk',
      columns: [t.organizationId, t.entityId, t.gatewayAccountId, t.gatewayKind],
      foreignColumns: [
        collectionAccounts.organizationId,
        collectionAccounts.entityId,
        collectionAccounts.id,
        collectionAccounts.kind,
      ],
    }),
    // The panel and the card, newest first; flags only; slice 14's bank-statement match.
    index('paystack_settlements_list_idx').on(t.organizationId, t.entityId, t.settledOn.desc()),
    index('paystack_settlements_flagged_idx')
      .on(t.organizationId, t.entityId, t.settledOn)
      .where(sql`${t.check} <> 'agrees'`),
    index('paystack_settlements_bank_idx').on(t.organizationId, t.bankAccountId, t.settledOn),
    index('paystack_settlements_connection_idx').on(t.organizationId, t.connectionId),
    index('paystack_settlements_gateway_idx').on(t.organizationId, t.gatewayAccountId),
    index('paystack_settlements_explained_by_idx')
      .on(t.explainedByUserId)
      .where(sql`${t.explainedByUserId} is not null`),
    check(
      'paystack_settlements_amounts',
      sql`${t.totalProcessed} >= 0 and ${t.totalFees} >= 0 and ${t.totalAmount} >= 0
        and ${t.effectiveAmount} >= 0 and ${t.expected} >= 0
        and (${t.deductions} is null or ${t.deductions} >= 0)`,
    ),
    check('paystack_settlements_payments', sql`${t.payments} >= 0`),
    check('paystack_settlements_bank_kind', sql`${t.bankKind} = 'bank'`),
    check('paystack_settlements_gateway_kind', sql`${t.gatewayKind} = 'gateway'`),
    check('paystack_settlements_currency', sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check(
      'paystack_settlements_paystack_id_length',
      sql`char_length(${t.paystackId}) between 1 and 40`,
    ),
    check(
      'paystack_settlements_agrees',
      sql`${t.check} <> 'agrees' or (${t.difference} = 0 and cardinality(${t.unknownReferences}) = 0)`,
    ),
    check('paystack_settlements_unknown_kept', sql`cardinality(${t.unknownReferences}) <= 20`),
    check(
      'paystack_settlements_explained',
      sql`((${t.explainedNote} is null) = (${t.explainedByUserId} is null)
          and (${t.explainedNote} is null) = (${t.explainedAt} is null))
        and (${t.explainedNote} is null or (${t.check} <> 'agrees'
          and char_length(${t.explainedNote}) between 5 and 500))`,
    ),
  ],
)

/**
 * Every payment a stored settlement listed (Finance slice 13 fix pass): its reference and the fee
 * on Paystack's line. A payment Vento Real Estate confirms only after its settlement was stored
 * (`unknown`) is linked to it here when it settles (settle.ts), its fee filled from this line.
 * Append-only with the settlement (0129).
 */
export const paystackSettlementReferences = pgTable(
  'paystack_settlement_references',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    settlementId: uuid().notNull(),
    reference: text().notNull(),
    /** The fee on Paystack's settlement line, naira; null when it gave none. */
    fees: money(),
    ...timestamps,
  },
  (t) => [
    unique('paystack_settlement_references_org_id_unique').on(t.organizationId, t.id),
    unique('paystack_settlement_references_unique').on(
      t.organizationId,
      t.settlementId,
      t.reference,
    ),
    foreignKey({
      name: 'paystack_settlement_references_settlement_fk',
      columns: [t.organizationId, t.entityId, t.settlementId],
      foreignColumns: [
        paystackSettlements.organizationId,
        paystackSettlements.entityId,
        paystackSettlements.id,
      ],
    }),
    foreignKey({
      name: 'paystack_settlement_references_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }),
    // settle.ts: the stored settlement that listed a reference, in the company.
    index('paystack_settlement_references_reference_idx').on(
      t.organizationId,
      t.entityId,
      t.reference,
    ),
    check(
      'paystack_settlement_references_length',
      sql`char_length(${t.reference}) between 1 and 200`,
    ),
    check('paystack_settlement_references_fees', sql`${t.fees} is null or ${t.fees} >= 0`),
  ],
)

/**
 * Who is reading a lineage's settlements and how it went (Finance slice 13 plan §3 "0128"): one
 * row per Paystack account and mode. A run claims it FOR UPDATE SKIP LOCKED with a 10-minute
 * lease; Paystack refusing or down backs it off (1, 2, 4 … 60 minutes). Bookkeeping, not a
 * record: rows are overwritten in place.
 */
export const paystackSettlementPulls = pgTable(
  'paystack_settlement_pulls',
  {
    id: id(),
    organizationId: org(),
    entityId: uuid().notNull(),
    accountRef: uuid().notNull(),
    mode: paystackMode().notNull(),
    /** When a run last claimed it (Read settlements now's 10 minutes count from here). */
    lastTriedAt: timestamptz(),
    /** When a run last finished reading without an error. */
    lastOkAt: timestamptz(),
    failures: smallint().notNull().default(0),
    /** Why the last run failed, in Vento Real Estate's words (never Paystack's body). */
    lastError: text(),
    leaseUntil: timestamptz(),
    /** The run holding the lease: only it may write how the run went. */
    leaseToken: uuid(),
    /** Not before this, after failures (the backoff). */
    nextAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    unique('paystack_settlement_pulls_org_id_unique').on(t.organizationId, t.id),
    unique('paystack_settlement_pulls_lineage_unique').on(
      t.organizationId,
      t.entityId,
      t.accountRef,
      t.mode,
    ),
    foreignKey({
      name: 'paystack_settlement_pulls_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }),
    check('paystack_settlement_pulls_failures', sql`${t.failures} >= 0`),
    check(
      'paystack_settlement_pulls_error_length',
      sql`${t.lastError} is null or char_length(${t.lastError}) <= 200`,
    ),
  ],
)
