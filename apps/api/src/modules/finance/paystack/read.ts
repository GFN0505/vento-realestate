import {
  type ConnectionStatus,
  collectionAccountLabel,
  hasPermission,
  joinNames,
  type PaystackCompanyCard,
  type PaystackSettlementsLine,
  type paystackCompaniesInput,
  type SettlementCheck,
  stepText,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { eligibleForRequest } from '@/approvals/eligibility'
import type { DbOrTx } from '@/db/client'
import { pageOffset, toPage } from '@/lib/paginate'
import {
  buyersNeeding,
  type PaystackServiceDeps,
  webhookReachable,
  webhookUrlOf,
} from './connections'
import { paystackPauses } from './stops'
import { virtualAccountCounts } from './virtual-accounts/list'

// `paystack.companies` (plan §5 "read.ts", §7 "Integrations page"): one card per company in the
// member's scope, by name. A fixed number of queries per page, whatever its size: the companies,
// their connections, their accounts, the last event per lineage, the buyers needing an account
// the waiting requests (connections and settlement changes) and the buyers' accounts by status. Nothing
// here reads a key: the card shows the mode and the last 4 characters only.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

type ConnRow = {
  id: string
  entity_id: string
  status: ConnectionStatus
  mode: 'test' | 'live'
  secret_key_last4: string
  settlement_account_id: string
  account_ref: string
  dva_status: 'available' | 'unavailable'
  dva_bank_name: string | null
  dva_unavailable_message: string | null
  same_account: boolean | null
  buyers_expected: number
  flag: 'key_rejected' | 'refusing' | null
  flag_message: string | null
  flagged_at: string | null
  approval_request_id: string | null
  approved_at: string | null
  ended_at: string | null
  ended_by: string | null
  connected_by: string | null
  version: number
  created_at: string
  last_event_at: string | null
}

const iso = (v: string | null) => (v === null ? null : new Date(v).toISOString())

/** Per company: its pending row, and the connection the card shows (live, else the latest ended). */
async function connectionsOf(tx: DbOrTx, org: string, entityIds: readonly string[]) {
  const ids = sql.join(
    entityIds.map((e) => sql`${e}::uuid`),
    sql`, `,
  )
  const result = await tx.execute<ConnRow>(sql`
    select * from (
      select distinct on (c.entity_id, c.status = 'pending') c.id, c.entity_id,
        c.status::text as status, c.mode::text as mode, c.secret_key_last4,
        c.settlement_account_id, c.account_ref, c.dva_status, c.dva_bank_name,
        c.dva_unavailable_message, c.same_account, c.buyers_expected, c.flag::text as flag,
        c.flag_message, c.flagged_at::text as flagged_at, c.approval_request_id,
        c.approved_at::text as approved_at, c.ended_at::text as ended_at, ue.name as ended_by,
        coalesce(ur.name, up.name) as connected_by, c.version, c.created_at::text as created_at,
        -- The lineage's newest event: one index step per connection in it (provider_events_last_idx, whose order this matches).
        (select max(latest.at) from paystack_connections l
          cross join lateral (
            select e.received_at as at from provider_events e
            where e.organization_id = l.organization_id and e.connection_id = l.id
            order by e.received_at desc nulls last limit 1) latest
          where l.account_ref = c.account_ref and l.organization_id = c.organization_id
        )::text as last_event_at
      from paystack_connections c
      left join users ur on ur.id = c.requested_by_user_id
      left join users up on up.id = c.prepared_by_user_id
      left join users ue on ue.id = c.ended_by_user_id
      where c.organization_id = ${org} and c.entity_id in (${ids})
        and c.status in ('pending', 'live', 'disconnected', 'replaced')
      order by c.entity_id, c.status = 'pending', (c.status = 'live') desc, c.created_at desc, c.id desc
    ) picked`)
  const pending = new Map<string, ConnRow>()
  const shown = new Map<string, ConnRow>()
  for (const r of result.rows) (r.status === 'pending' ? pending : shown).set(r.entity_id, r)
  return { pending, shown }
}

type AccountRow = {
  id: string
  entity_id: string
  bank_name: string
  account_name: string
  account_number: string | null
  live_ngn_bank: boolean
}

async function accountsOf(tx: DbOrTx, org: string, entityIds: readonly string[]) {
  const ids = sql.join(
    entityIds.map((e) => sql`${e}::uuid`),
    sql`, `,
  )
  const result = await tx.execute<AccountRow>(sql`
    select id, entity_id, bank_name, account_name, account_number,
      (kind = 'bank' and currency = 'NGN' and archived_at is null) as live_ngn_bank
    from collection_accounts
    where organization_id = ${org} and entity_id in (${ids}) and kind = 'bank'
    order by lower(bank_name), account_number, id`)
  return result.rows
}

const labelOf = (a: AccountRow) =>
  collectionAccountLabel({
    kind: 'bank',
    bankName: a.bank_name,
    accountName: a.account_name,
    accountNumber: a.account_number,
  })

/** "Olumide Bankole" when one or two people can decide now, else the step's roles. */
async function waitingFor(tx: DbOrTx, org: string, requestId: string): Promise<string> {
  const people = await eligibleForRequest(tx, org, requestId, 3)
  if (people.length > 0 && people.length <= 2) return joinNames(people.map((p) => p.name))
  const roles = await tx.execute<{ name: string }>(sql`
    select ro.name from approval_requests q
    join approval_request_step_roles sr on sr.organization_id = q.organization_id
      and sr.request_id = q.id and sr.position = q.current_step
    join roles ro on ro.organization_id = sr.organization_id and ro.id = sr.role_id
    where q.organization_id = ${org} and q.id = ${requestId}
    order by lower(ro.name)`)
  return stepText(roles.rows.map((r) => r.name))
}

/** Per company: a settlement change still waiting for approval, with the account it asks for. */
async function settlementRequests(tx: DbOrTx, org: string, entityIds: readonly string[]) {
  const result = await tx.execute<{ id: string; entity_id: string; account_id: string }>(sql`
    select id, subject_id as entity_id, payload->>'settlementAccountId' as account_id
    from approval_requests
    where organization_id = ${org} and action_key = 'finance.paystack.connect'
      and subject_type = 'paystack_company' and status = 'pending' and expires_at > now()
      and payload->>'kind' = 'settlement'
      and subject_id in (${sql.join(
        entityIds.map((e) => sql`${e}::uuid`),
        sql`, `,
      )})`)
  return new Map(result.rows.map((r) => [r.entity_id, r]))
}

/** Pending requests still waiting (an ended one reads as not sent). */
async function liveRequests(tx: DbOrTx, org: string, ids: readonly string[]) {
  if (ids.length === 0) return new Set<string>()
  const result = await tx.execute<{ id: string }>(sql`
    select id from approval_requests where organization_id = ${org} and status = 'pending'
      and id in (${sql.join(
        ids.map((i) => sql`${i}::uuid`),
        sql`, `,
      )})`)
  return new Set(result.rows.map((r) => r.id))
}

type PaymentsRow = { entity_id: string; last_receipt_at: string | null; stuck: number }

/**
 * Per company (Finance slice 12 plan §5 "Home and the card"): when Paystack last brought money
 * Vento receipted, one index step each (paystack_transactions_paid_idx), and how many events
 * Vento gave up on after 8 tries (Try again re-queues them).
 */
async function paymentsOf(tx: DbOrTx, org: string, entityIds: readonly string[]) {
  const result = await tx.execute<PaymentsRow>(sql`
    select e.id as entity_id,
      (select t.paid_at from paystack_transactions t
        where t.organization_id = ${org} and t.entity_id = e.id and t.outcome = 'receipted'
        order by t.paid_at desc limit 1)::text as last_receipt_at,
      (select count(*) from provider_events p
        where p.organization_id = ${org} and p.entity_id = e.id and p.status = 'failed'
          and p.next_attempt_at is null)::int as stuck
    from entities e
    where e.organization_id = ${org} and e.id in (${sql.join(
      entityIds.map((i) => sql`${i}::uuid`),
      sql`, `,
    )})`)
  return new Map(result.rows.map((r) => [r.entity_id, r]))
}

type SettlementsRow = {
  entity_id: string
  last_settled_on: string | null
  last_paid: string | null
  last_currency: string | null
  last_check: SettlementCheck | null
  read_at: string | null
  failing: boolean
  flagged: number
  flag_id: string | null
  flag_settled_on: string | null
  flag_check: SettlementCheck | null
  flag_difference: string | null
  flag_currency: string | null
}

/**
 * Per company (Finance slice 13 plan §5 "paystack/read.ts"): the newest settlement (one index
 * step, paystack_settlements_list_idx), the flagged ones not yet explained (the partial index)
 * with the newest of them, and how the pulls went. One grouped read for the page's companies.
 */
async function settlementsOf(tx: DbOrTx, org: string, entityIds: readonly string[]) {
  const result = await tx.execute<SettlementsRow>(sql`
    select e.id as entity_id, last.settled_on::text as last_settled_on,
      last.effective_amount::text as last_paid, last.currency::text as last_currency,
      last."check"::text as last_check,
      pulls.read_at::text as read_at, coalesce(pulls.failing, false) as failing,
      coalesce(flags.n, 0)::int as flagged, flag.id as flag_id,
      flag.settled_on::text as flag_settled_on, flag."check"::text as flag_check,
      flag.difference::text as flag_difference, flag.currency::text as flag_currency
    from entities e
    left join lateral (select s.settled_on, s.effective_amount, s.currency, s."check"
      from paystack_settlements s
      where s.organization_id = e.organization_id and s.entity_id = e.id
      order by s.settled_on desc, s.id desc limit 1) last on true
    left join lateral (select count(*) as n from paystack_settlements s
      where s.organization_id = e.organization_id and s.entity_id = e.id
        and s."check" <> 'agrees' and s.explained_at is null) flags on true
    left join lateral (select s.id, s.settled_on, s."check", s.difference, s.currency
      from paystack_settlements s
      where s.organization_id = e.organization_id and s.entity_id = e.id
        and s."check" <> 'agrees' and s.explained_at is null
      order by s.settled_on desc, s.id desc limit 1) flag on true
    left join lateral (select max(p.last_ok_at) as read_at, bool_or(p.failures > 0) as failing
      from paystack_settlement_pulls p
      where p.organization_id = e.organization_id and p.entity_id = e.id) pulls on true
    where e.organization_id = ${org} and e.id in (${sql.join(
      entityIds.map((i) => sql`${i}::uuid`),
      sql`, `,
    )})`)
  return new Map(result.rows.map((r) => [r.entity_id, r]))
}

function settlementsLine(r: SettlementsRow | undefined): PaystackSettlementsLine {
  return {
    lastSettledOn: r?.last_settled_on ?? null,
    lastPaid: r?.last_paid ?? null,
    currency: r?.last_currency ?? null,
    lastCheck: r?.last_check ?? null,
    readAt: iso(r?.read_at ?? null),
    failing: r?.failing ?? false,
    flagged: r?.flagged ?? 0,
    flag:
      r?.flag_id &&
      r.flag_settled_on &&
      r.flag_check &&
      r.flag_difference !== null &&
      r.flag_currency
        ? {
            id: r.flag_id,
            settledOn: r.flag_settled_on,
            check: r.flag_check,
            difference: r.flag_difference,
            currency: r.flag_currency,
          }
        : null,
  }
}

export async function paystackCompanies(
  ctx: Ctx,
  input: z.output<typeof paystackCompaniesInput>,
  deps: Pick<PaystackServiceDeps, 'webOrigin'>,
) {
  const org = ctx.organizationId
  // A member limited to projects sees no company's settings (plan §6).
  if (ctx.member.projectIds !== null) return toPage([], input, 0)
  const scope =
    ctx.member.entityIds === null
      ? sql``
      : ctx.member.entityIds.length === 0
        ? sql`and false`
        : sql`and e.id in (${sql.join(
            ctx.member.entityIds.map((i) => sql`${i}::uuid`),
            sql`, `,
          )})`
  const only = input.entityId ? sql`and e.id = ${input.entityId}` : sql``
  const { limit, offset } = pageOffset(input)
  const companies = await ctx.db.execute<{ id: string; name: string; total: number }>(sql`
    select e.id, e.name, count(*) over ()::int as total from entities e
    where e.organization_id = ${org} and e.archived_at is null ${scope} ${only}
    order by lower(e.name), e.id
    limit ${limit} offset ${offset}`)
  const total = companies.rows[0]?.total ?? 0
  const entityIds = companies.rows.map((c) => c.id)
  if (entityIds.length === 0) return toPage([], input, total)
  const [{ pending, shown }, accounts, needed, counts, settling, payments, settled, pauses] =
    await Promise.all([
      connectionsOf(ctx.db, org, entityIds),
      accountsOf(ctx.db, org, entityIds),
      buyersNeeding(ctx.db, org, entityIds),
      virtualAccountCounts(ctx.db, org, entityIds),
      settlementRequests(ctx.db, org, entityIds),
      paymentsOf(ctx.db, org, entityIds),
      settlementsOf(ctx.db, org, entityIds),
      paystackPauses(ctx.db, org, entityIds),
    ])
  const requestIds = [...pending.values()].flatMap((p) =>
    p.approval_request_id ? [p.approval_request_id] : [],
  )
  const waiting = await liveRequests(ctx.db, org, requestIds)
  for (const r of settling.values()) waiting.add(r.id)
  // Every card's "waiting for" at once, not one card after another.
  const waitingWords = new Map(
    await Promise.all(
      [...waiting].map(async (id) => [id, await waitingFor(ctx.db, org, id)] as const),
    ),
  )
  const canEdit = hasPermission(ctx.member.permissions, 'finance', 'edit')
  const reachable = webhookReachable(deps.webOrigin)
  const labels = new Map(accounts.map((a) => [a.id, labelOf(a)]))
  const items: PaystackCompanyCard[] = []
  for (const company of companies.rows) {
    const c = shown.get(company.id) ?? null
    const p = pending.get(company.id) ?? null
    const settles = (id: string) => ({ id, label: labels.get(id) ?? 'An account' })
    const requestId =
      p?.approval_request_id && waiting.has(p.approval_request_id) ? p.approval_request_id : null
    items.push({
      entity: { id: company.id, name: company.name },
      canConnect: canEdit,
      connection: c && {
        id: c.id,
        status: c.status,
        mode: c.mode,
        keyLast4: c.secret_key_last4,
        settlesTo: settles(c.settlement_account_id),
        webhookUrl: webhookUrlOf(deps.webOrigin, c.account_ref),
        webhookReachable: reachable,
        connectedAt: iso(c.approved_at),
        connectedBy: c.connected_by,
        lastEventAt: iso(c.last_event_at),
        flag:
          c.flag && c.flagged_at
            ? {
                kind: c.flag,
                message: c.flag_message ?? '',
                at: new Date(c.flagged_at).toISOString(),
              }
            : null,
        dva: {
          status: c.dva_status,
          bankName: c.dva_bank_name,
          message: c.dva_unavailable_message,
        },
        virtualAccounts: {
          ...(counts.get(company.id) ?? { active: 0, pending: 0, failed: 0 }),
          needed: needed.get(company.id) ?? 0,
        },
        settlementRequest: (() => {
          const r = c.status === 'live' ? settling.get(company.id) : undefined
          return r
            ? {
                id: r.id,
                settlesTo: settles(r.account_id),
                waitingFor: waitingWords.get(r.id) ?? '',
              }
            : null
        })(),
        payments: {
          lastReceiptAt: iso(payments.get(company.id)?.last_receipt_at ?? null),
          stuck: payments.get(company.id)?.stuck ?? 0,
          settlements: settlementsLine(settled.get(company.id)),
        },
        endedAt: c.status === 'live' ? null : iso(c.ended_at),
        endedBy: c.status === 'live' ? null : c.ended_by,
        version: c.version,
      },
      pending: p && {
        id: p.id,
        mode: p.mode,
        keyLast4: p.secret_key_last4,
        settlesTo: settles(p.settlement_account_id),
        sameAccount: p.same_account,
        buyersExpected: p.buyers_expected,
        request: requestId
          ? { id: requestId, waitingFor: waitingWords.get(requestId) ?? '' }
          : null,
        preparedAt: new Date(p.created_at).toISOString(),
        webhookUrl: webhookUrlOf(deps.webOrigin, p.account_ref),
      },
      settlementOptions: accounts
        .filter((a) => a.entity_id === company.id && a.live_ngn_bank)
        .map((a) => ({ id: a.id, label: labelOf(a) })),
      paused: pauses.get(company.id) ?? null,
    })
  }
  return toPage(items, input, total)
}
