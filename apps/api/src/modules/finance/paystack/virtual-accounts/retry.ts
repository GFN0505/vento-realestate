import {
  PAYSTACK_NOTHING_TO_RETRY_MESSAGE,
  type retryVirtualAccountsInput,
  stillMissingMessage,
  type VirtualAccountFailure,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { paystackCustomerOf } from '@/integrations/paystack/names'
import { conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { paystackCompany } from '../connections'

// **Try again** and **Try all again** (plan §5 "retry.ts"): failed rows back to pending, tried at
// once with their tries reset. A row failing for something on the contact (no email, no phone,
// one name) is checked first: one asked for by name that still lacks it is refused with words
// ("Chidi Eze still has no phone number."); Try all again leaves such rows where they are. Try
// again also clears the connection's `refusing` flag, so the runner carries on (`key_rejected`
// needs Change keys); clearing it is audited with who did it. Retrying rows isn't: failures are
// shown and counted, not audited (plan §5). An id that isn't one of this company's buyers'
// accounts (another organization's, another company's) is NOT_FOUND.

type Failed = {
  id: string
  failure: VirtualAccountFailure
  name: string
  email: string | null
  phone: string | null
  contact_id: string
}

const FIXED_ON_CONTACT = new Set<VirtualAccountFailure>([
  'missing_email',
  'missing_phone',
  'name_incomplete',
])

/** The contact still lacks what this failure says. */
function stillHolds(r: Failed): boolean {
  if (!FIXED_ON_CONTACT.has(r.failure)) return false
  const payload = paystackCustomerOf({
    id: r.contact_id,
    name: r.name,
    email: r.email,
    phone: r.phone,
  })
  return !payload.ok && payload.failure === r.failure
}

export async function retryVirtualAccounts(
  ctx: ServiceContext,
  input: z.output<typeof retryVirtualAccountsInput>,
): Promise<{ queued: number; entityId: string }> {
  return ctx.db.transaction(async (tx) => {
    const company = await paystackCompany(tx, ctx, input.entityId, { write: true })
    const only = input.ids
      ? sql`and va.id in (${sql.join(
          input.ids.map((i) => sql`${i}::uuid`),
          sql`, `,
        )})`
      : sql``
    const found = await tx.execute<Failed>(sql`
      select va.id, va.failure::text as failure, c.name, c.email, c.phone, c.id as contact_id
      from virtual_accounts va
      join contacts c on c.organization_id = va.organization_id and c.id = va.contact_id
      where va.organization_id = ${ctx.organizationId} and va.entity_id = ${company.id}
        and va.status = 'failed' ${only}
      order by lower(c.name), va.id
      for update of va`)
    if (input.ids) {
      const known = await tx.execute<{ id: string }>(sql`select va.id from virtual_accounts va
        where va.organization_id = ${ctx.organizationId} and va.entity_id = ${company.id}
          and va.id in (${sql.join(
            input.ids.map((i) => sql`${i}::uuid`),
            sql`, `,
          )})`)
      if (known.rows.length < new Set(input.ids).size) throw notFound()
    }
    const stuck = found.rows.find(stillHolds)
    if (input.ids && stuck) {
      throw conflict('still_missing', stillMissingMessage(stuck.name, stuck.failure) ?? '')
    }
    const ids = found.rows.filter((r) => !stillHolds(r)).map((r) => r.id)
    const cleared = await tx.execute<{ id: string; flag_message: string | null }>(sql`
      with was as (select id, flag_message from paystack_connections
        where organization_id = ${ctx.organizationId} and entity_id = ${company.id}
          and status = 'live' and flag = 'refusing' for update)
      update paystack_connections c set flag = null, flag_message = null, flagged_at = null,
        updated_at = now()
      from was where c.organization_id = ${ctx.organizationId} and c.id = was.id
      returning c.id, was.flag_message`)
    for (const c of cleared.rows) {
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: 'finance.paystack.flag_cleared',
        actor: actorOf(ctx),
        target: { type: 'entity', id: company.id, label: company.name },
        metadata: {
          entityId: company.id,
          connectionId: c.id,
          flag: 'refusing',
          message: c.flag_message,
          retried: ids.length,
        },
      })
    }
    if (ids.length === 0 && (cleared.rowCount ?? 0) === 0) {
      throw conflict('nothing_to_retry', PAYSTACK_NOTHING_TO_RETRY_MESSAGE)
    }
    if (ids.length > 0) {
      await tx.execute(sql`
        update virtual_accounts set status = 'pending', failure = null, provider_message = null,
          attempts = 0, throttles = 0, next_attempt_at = now(), updated_at = now()
        where organization_id = ${ctx.organizationId} and id in (${sql.join(
          ids.map((i) => sql`${i}::uuid`),
          sql`, `,
        )})`)
    }
    return { queued: ids.length, entityId: company.id }
  })
}
