import type {
  PaystackCompanyOption,
  PaystackStopRow,
  PaystackSwitchesPage,
  PaystackSwitchState,
} from '@vento/shared/console'
import { listPaystackStopsInput } from '@vento/shared/console'
import { desc, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { organizations, platformAuditEvents } from '@/db/schema'
import { pageOffset, toPage } from '@/lib/paginate'
import { organizationById } from '../operations/common'
import { newestSwitch, type SwitchRow, startsOn } from '../operations/paystack-switches'
import { ACTIVITY_COLUMNS, toActivityRow } from './activity.service'

// Payments → Paystack on or off (three ways to get paid, plan §9a; B6): the two everyone switches,
// how many companies are stopped or connected, and the last changes. A fixed number of reads.

function stateOf(row: SwitchRow | null, on: boolean): PaystackSwitchState {
  return row
    ? {
        isOn: row.isOn,
        changedAt: row.changedAt.toISOString(),
        byName: row.byName,
        reason: row.reason,
        customerMessage: row.customerMessage,
      }
    : { isOn: on, changedAt: null, byName: null, reason: null, customerMessage: null }
}

export async function get(db: DbOrTx): Promise<PaystackSwitchesPage> {
  const [all, vento, counts, recent] = await runQueries(db, [
    () => newestSwitch(db, 'all'),
    () => newestSwitch(db, 'vento'),
    () =>
      db.execute<{ stopped: number; connected: number }>(sql`select
        (select count(*) from paystack_company_stops where cleared_at is null)::int as stopped,
        (select count(distinct (organization_id, entity_id)) from paystack_connections
          where status = 'live')::int as connected`),
    () =>
      db
        .select(ACTIVITY_COLUMNS)
        .from(platformAuditEvents)
        .leftJoin(organizations, eq(organizations.id, platformAuditEvents.organizationId))
        .where(eq(platformAuditEvents.targetType, 'paystack'))
        .orderBy(desc(platformAuditEvents.createdAt), desc(platformAuditEvents.id))
        .limit(10),
  ])
  return {
    all: stateOf(all, startsOn('all')),
    // V4 makes it available; until then nothing uses Vento's Paystack and it stays off.
    vento: { ...stateOf(vento, startsOn('vento')), available: false },
    stopped: counts.rows[0]?.stopped ?? 0,
    connected: counts.rows[0]?.connected ?? 0,
    recentChanges: recent.map(toActivityRow),
  }
}

type StopRow = {
  id: string
  organization_id: string
  organization_name: string
  entity_id: string
  company_name: string
  created_at: string
  by_name: string | null
  reason: string
  customer_message: string
  connected: boolean
  total: number
}

export async function stops(
  db: DbOrTx,
  raw: z.input<typeof listPaystackStopsInput>,
): Promise<{ items: PaystackStopRow[]; page: number; pageSize: number; total: number }> {
  const input = listPaystackStopsInput.parse(raw)
  const { limit, offset } = pageOffset(input)
  const r = await db.execute<StopRow>(sql`
    select cs.id, cs.organization_id, o.name as organization_name, cs.entity_id,
      e.name as company_name, cs.created_at::text as created_at, u.name as by_name, cs.reason,
      cs.customer_message,
      exists (select 1 from paystack_connections c where c.organization_id = cs.organization_id
        and c.entity_id = cs.entity_id and c.status = 'live') as connected,
      count(*) over ()::int as total
    from paystack_company_stops cs
    join organizations o on o.id = cs.organization_id
    join entities e on e.organization_id = cs.organization_id and e.id = cs.entity_id
    left join users u on u.id = cs.stopped_by_user_id
    where cs.cleared_at is null
    order by cs.created_at desc, cs.id desc
    limit ${limit} offset ${offset}`)
  const items = r.rows.map((row) => ({
    id: row.id,
    organization: { id: row.organization_id, name: row.organization_name },
    company: { id: row.entity_id, name: row.company_name },
    since: new Date(row.created_at).toISOString(),
    byName: row.by_name,
    reason: row.reason,
    customerMessage: row.customer_message,
    connected: row.connected,
  }))
  // A page past the end has no rows to carry the count: count again (rare).
  const total =
    r.rows[0]?.total ??
    (offset > 0
      ? ((
          await db.execute<{ n: number }>(
            sql`select count(*)::int as n from paystack_company_stops where cleared_at is null`,
          )
        ).rows[0]?.n ?? 0)
      : 0)
  return toPage(items, input, total)
}

/** One organization's companies (bounded by its company limit), archived ones last. */
export async function companies(
  db: DbOrTx,
  organizationId: string,
): Promise<PaystackCompanyOption[]> {
  await organizationById(db, organizationId)
  const r = await db.execute<{
    id: string
    name: string
    archived: boolean
    connected: boolean
    stop_id: string | null
  }>(sql`select e.id, e.name, (e.status::text = 'archived') as archived,
      exists (select 1 from paystack_connections c where c.organization_id = e.organization_id
        and c.entity_id = e.id and c.status = 'live') as connected,
      cs.id as stop_id
    from entities e
    left join paystack_company_stops cs on cs.organization_id = e.organization_id
      and cs.entity_id = e.id and cs.cleared_at is null
    where e.organization_id = ${organizationId}
    order by (e.status::text = 'archived'), lower(e.name), e.id`)
  return r.rows.map((row) => ({
    id: row.id,
    name: row.name,
    archived: row.archived,
    connected: row.connected,
    stopId: row.stop_id,
  }))
}
