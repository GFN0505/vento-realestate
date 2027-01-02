import type { PaystackKind, PaystackPause, PaystackSwitchScope } from '@vento/shared'
import { type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'

// Whether Vento Real Estate's console has Paystack off for a company (three ways to get paid,
// plan §9a; B6). Any "off" wins: all Paystack off for everyone, Vento's Paystack off for
// everyone (only for `vento` connections, V4), or the company stopped by itself. Kept against the
// company, never the connection, so reconnecting or changing kind can't get round it.
//
// Read only where something *new* would start: `takesCardNow` (pay-links.ts, through the link's
// facts), `startCheckout` (checked again just before Paystack is called), `printableVirtualAccounts`
// and the virtual account runner. Never by the webhook, verify, settle, the sweeps, Requery or
// settlements: money already on its way is always recorded.

/** The scope's newest row's `is_on`: the row nothing follows (the chain in 0140). Null: no row. */
function newestIsOn(scope: PaystackSwitchScope): SQL {
  return sql`(select s.is_on from paystack_switches s
    where s.scope = ${scope}::paystack_switch_scope
      and not exists (select 1 from paystack_switches n
        where n.scope = s.scope and n.previous_id = s.id))`
}

/**
 * A boolean SQL expression: is Paystack stopped for this company? `org` and `entity` are column
 * references (or parameters) of the caller's query. `kind` is the connection's: always `own`
 * until V4, which passes the connection's `account_kind`.
 */
export function paystackStoppedSql(org: SQL, entity: SQL, kind: PaystackKind = 'own'): SQL {
  // No row: `all` is on and `vento` is off (plan §6 M8).
  const everyone = sql`coalesce(not ${newestIsOn('all')}, false)`
  const vento = kind === 'vento' ? sql` or coalesce(not ${newestIsOn('vento')}, true)` : sql``
  return sql`(${everyone}${vento} or exists (select 1 from paystack_company_stops cs
    where cs.organization_id = ${org} and cs.entity_id = ${entity} and cs.cleared_at is null))`
}

/** One company: is Paystack stopped now? One read. */
export async function paystackStopped(
  db: DbOrTx,
  organizationId: string,
  entityId: string,
  kind: PaystackKind = 'own',
): Promise<boolean> {
  const r = await db.execute<{ stopped: boolean }>(
    sql`select ${paystackStoppedSql(
      sql`${organizationId}::uuid`,
      sql`${entityId}::uuid`,
      kind,
    )} as stopped`,
  )
  return r.rows[0]?.stopped === true
}

type PauseRow = {
  entity_id: string
  company_message: string | null
  company_since: string | null
  everyone_message: string | null
  everyone_since: string | null
}

/**
 * Why each of these companies is paused, for its Finance card, by entity id (absent: not
 * paused). The words staff chose for customers, never their internal reason. The company's own
 * stop is named first: it outlasts the everyone switch coming back on. One read.
 */
export async function paystackPauses(
  db: DbOrTx,
  organizationId: string,
  entityIds: readonly string[],
): Promise<Map<string, PaystackPause>> {
  if (entityIds.length === 0) return new Map()
  const r = await db.execute<PauseRow>(sql`
    with everyone as (
      select s.customer_message, s.created_at from paystack_switches s
      where s.scope = 'all' and not s.is_on
        and not exists (select 1 from paystack_switches n
          where n.scope = s.scope and n.previous_id = s.id))
    select e.id as entity_id, cs.customer_message as company_message,
      cs.created_at::text as company_since, everyone.customer_message as everyone_message,
      everyone.created_at::text as everyone_since
    from entities e
    left join paystack_company_stops cs on cs.organization_id = e.organization_id
      and cs.entity_id = e.id and cs.cleared_at is null
    left join everyone on true
    where e.organization_id = ${organizationId} and e.id in (${sql.join(
      entityIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})`)
  const out = new Map<string, PaystackPause>()
  for (const row of r.rows) {
    if (row.company_message && row.company_since) {
      out.set(row.entity_id, {
        by: 'company',
        message: row.company_message,
        since: new Date(row.company_since).toISOString(),
      })
    } else if (row.everyone_message && row.everyone_since) {
      out.set(row.entity_id, {
        by: 'everyone',
        message: row.everyone_message,
        since: new Date(row.everyone_since).toISOString(),
      })
    }
  }
  return out
}
