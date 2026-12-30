import { type CreditNoteRow, creditNoteRef, type creditNotesInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { notFound } from '@/lib/errors'
import { pageOffset, toPage } from '@/lib/paginate'
import { taxCompany } from './scope'

// `taxes.creditNotes` (Finance slice 10 plan §4): a remittance's credit notes by number, with
// their email state, for the panel under a remittance. The vendor's name and the WHT come from
// the frozen snapshot, as the note prints them; never a TIN.

type Row = {
  id: string
  number: number
  vendor: string
  wht: string
  email_status: CreditNoteRow['email']
  emailed_at: Date | null
  total: number
}

export async function listCreditNotes(
  ctx: ServiceContext,
  input: z.output<typeof creditNotesInput>,
) {
  const org = ctx.organizationId
  const head = await ctx.db.execute<{ entity_id: string }>(sql`
    select entity_id from wht_remittances where organization_id = ${org} and id = ${input.remittanceId}`)
  const entityId = head.rows[0]?.entity_id
  if (!entityId) throw notFound()
  await taxCompany(ctx.db, ctx, entityId, { write: false })
  const { limit, offset } = pageOffset(input)
  const { rows } = await ctx.db.execute<Row>(sql`
    select n.id, n.number, n.snapshot #>> '{vendor,name}' as vendor,
      n.snapshot ->> 'totalWht' as wht, n.email_status, n.emailed_at,
      count(*) over ()::int as total
    from wht_credit_notes n
    where n.organization_id = ${org} and n.remittance_id = ${input.remittanceId}
    order by n.number
    limit ${limit} offset ${offset}`)
  let total = rows[0]?.total ?? 0
  if (!rows.length && input.page > 1) {
    const c = await ctx.db.execute<{ n: number }>(sql`
      select count(*)::int as n from wht_credit_notes
      where organization_id = ${org} and remittance_id = ${input.remittanceId}`)
    total = c.rows[0]?.n ?? 0
  }
  return toPage(
    rows.map(
      (r): CreditNoteRow => ({
        id: r.id,
        number: creditNoteRef(r.number),
        vendor: r.vendor,
        wht: r.wht,
        email: r.email_status,
        emailedAt: r.emailed_at ? new Date(r.emailed_at).toISOString() : null,
        cancelled: false,
      }),
    ),
    input,
    total,
  )
}
