import {
  type SaleAccount,
  VIRTUAL_ACCOUNT_FAILURE_WORDS,
  type VirtualAccountFailure,
  type VirtualAccountRow,
  type VirtualAccountStatus,
  type virtualAccountsInput,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { pageOffset, toPage } from '@/lib/paginate'
import { subscriptionInScope } from '@/modules/payments/receipt-access'
import { paystackCompany } from '../connections'
import { staffVirtualAccount } from './printable'

// The buyers' accounts panel (plan §4 `paystack.virtualAccounts`, §7) and the sale page's line
// (`paystack.saleAccount`). Finance view sees the company's rows in its scope; Sales view sees a
// sale's buyer's own account only while it can receive money (rule 13). Paystack's words for a
// refusal are shown to Finance only.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

type Row = {
  id: string
  contact_id: string
  contact_name: string
  status: VirtualAccountStatus
  failure: VirtualAccountFailure | null
  provider_message: string | null
  bank_name: string | null
  account_name: string | null
  account_number: string | null
  updated_at: string
  total: number
}

/** "Paystack refused: <Paystack's words>" for a refusal; the fixed words otherwise. */
function reasonOf(r: Row): VirtualAccountRow['reason'] {
  if (r.status !== 'failed' || !r.failure) return null
  const words = VIRTUAL_ACCOUNT_FAILURE_WORDS[r.failure].words
  return {
    code: r.failure,
    words:
      r.failure === 'provider_refused' && r.provider_message
        ? `${words}: ${r.provider_message}`
        : words,
  }
}

/** `paystack.virtualAccounts`: the company in scope, its current rows, 25 a page, by buyer. */
export async function listVirtualAccounts(
  ctx: Ctx,
  input: z.output<typeof virtualAccountsInput>,
): Promise<{ items: VirtualAccountRow[]; page: number; pageSize: number; total: number }> {
  const company = await paystackCompany(ctx.db, ctx, input.entityId, { write: false })
  const { limit, offset } = pageOffset(input)
  const status = input.status
    ? sql`va.status = ${input.status}`
    : sql`va.status in ('pending', 'active', 'failed')`
  const result = await ctx.db.execute<Row>(sql`
    select va.id, va.contact_id, c.name as contact_name, va.status::text as status,
      va.failure::text as failure, va.provider_message, va.bank_name, va.account_name,
      va.account_number, va.updated_at::text as updated_at, count(*) over ()::int as total
    from virtual_accounts va
    join contacts c on c.organization_id = va.organization_id and c.id = va.contact_id
    where va.organization_id = ${ctx.organizationId} and va.entity_id = ${company.id}
      and ${status}
    order by lower(c.name), va.id
    limit ${limit} offset ${offset}`)
  const items = result.rows.map(
    (r): VirtualAccountRow => ({
      id: r.id,
      contact: { id: r.contact_id, name: r.contact_name },
      status: r.status,
      reason: reasonOf(r),
      account:
        r.status === 'active' && r.bank_name && r.account_name && r.account_number
          ? { bankName: r.bank_name, accountName: r.account_name, accountNumber: r.account_number }
          : null,
      updatedAt: new Date(r.updated_at).toISOString(),
    }),
  )
  return toPage(items, input, result.rows[0]?.total ?? 0)
}

/** Each company's counts for the Integrations cards, in one grouped read. */
export async function virtualAccountCounts(
  db: DbOrTx,
  organizationId: string,
  entityIds: readonly string[],
): Promise<Map<string, { active: number; pending: number; failed: number }>> {
  if (entityIds.length === 0) return new Map()
  const result = await db.execute<{ entity_id: string; status: string; n: number }>(sql`
    select entity_id, status::text as status, count(*)::int as n from virtual_accounts
    where organization_id = ${organizationId}
      and entity_id in (${sql.join(
        entityIds.map((e) => sql`${e}::uuid`),
        sql`, `,
      )})
      and status in ('pending', 'active', 'failed')
    group by entity_id, status`)
  const out = new Map<string, { active: number; pending: number; failed: number }>()
  for (const r of result.rows) {
    const counts = out.get(r.entity_id) ?? { active: 0, pending: 0, failed: 0 }
    if (r.status === 'active' || r.status === 'pending' || r.status === 'failed') {
      counts[r.status] = r.n
    }
    out.set(r.entity_id, counts)
  }
  return out
}

/**
 * `paystack.saleAccount`: the sale in the viewer's scope (NOT_FOUND otherwise, Sales' own rules,
 * projects included), then its buyer's own account while it can receive money, or null; while
 * Vento Real Estate has Paystack paused, still shown with `pausedByVento` (never printed).
 */
export async function saleAccountFor(ctx: Ctx, subscriptionId: string): Promise<SaleAccount> {
  const sale = await subscriptionInScope(ctx.db, ctx, subscriptionId)
  // Staff still see it while Vento Real Estate has Paystack paused, marked so (decision 4).
  return staffVirtualAccount(ctx.db, ctx.organizationId, sale)
}
