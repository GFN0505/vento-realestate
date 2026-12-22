import { type SQL, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { coversEntitySql, isOrganizationWideSql } from '@/access/effective-limits'
import { uuidArray } from '@/approvals/eligibility'
import type { DbOrTx } from '@/db/client'

// Who else could verify a buyer's KYC (Sales slice 2 plan §2, owner answer 3): verification is
// the checker for KYC capture, so the person who saved the details, and the sale's agent, verify
// only when nobody else could. The agents and companies come from the buyer's open subscriptions
// (slice 3).

type Ctx = Pick<ServiceContext, 'organizationId'>

const OPEN = sql`s.status in ('offered', 'active', 'completed')`

/** The users who sold to this buyer: the agents of their open subscriptions. */
export async function salesAgentsOf(db: DbOrTx, ctx: Ctx, contactId: string): Promise<string[]> {
  const { rows } = await db.execute<{ user_id: string }>(sql`
    select distinct s.sales_agent_user_id as user_id from subscriptions s
    where s.organization_id = ${ctx.organizationId} and s.contact_id = ${contactId} and ${OPEN}`)
  return rows.map((r) => r.user_id)
}

/** The companies of the buyer's open subscriptions. */
export async function buyerCompaniesOf(db: DbOrTx, ctx: Ctx, contactId: string): Promise<string[]> {
  const { rows } = await db.execute<{ entity_id: string }>(sql`
    select distinct s.entity_id from subscriptions s
    where s.organization_id = ${ctx.organizationId} and s.contact_id = ${contactId} and ${OPEN}`)
  return rows.map((r) => r.entity_id)
}

/**
 * The buyer's highest open contract price in naira (offered or active), for the source of funds
 * rule (question 7); null without one.
 */
export async function highestOpenPriceNgn(
  db: DbOrTx,
  ctx: Ctx,
  contactId: string,
): Promise<string | null> {
  const { rows } = await db.execute<{ price: string | null }>(sql`
    select max(s.contract_price_ngn)::text as price from subscriptions s
    where s.organization_id = ${ctx.organizationId} and s.contact_id = ${contactId}
      and s.status in ('offered', 'active')`)
  return rows[0]?.price ?? null
}

/**
 * Whether an active member, other than the excluded people, could verify: their role has
 * Compliance edit and Sales view, and their company access covers every company of the buyer's
 * sales (with none, any member's does).
 */
export async function otherVerifierExists(
  db: DbOrTx,
  ctx: Ctx,
  options: { excludeUserIds: readonly string[]; entityIds: readonly string[] },
): Promise<boolean> {
  const member = sql`m.id`
  const has = (module: string, action: string): SQL => sql`exists (
    select 1 from role_permissions rp
    where rp.organization_id = m.organization_id and rp.role_id = m.role_id
      and rp.module = ${module}::permission_module and rp.action = ${action}::permission_action)`
  const covers = options.entityIds.length
    ? sql`(${isOrganizationWideSql(member)} or (${sql.join(
        options.entityIds.map((e) => coversEntitySql(member, e)),
        sql` and `,
      )}))`
    : sql`true`
  const { rows } = await db.execute<{ found: boolean }>(sql`
    select exists (
      select 1 from members m
      where m.organization_id = ${ctx.organizationId}
        and m.status = 'active'
        and not (m.user_id = any(${uuidArray(options.excludeUserIds)}))
        and ${has('compliance', 'edit')}
        and ${has('sales', 'view')}
        and ${covers}
    ) as found`)
  return rows[0]?.found === true
}
