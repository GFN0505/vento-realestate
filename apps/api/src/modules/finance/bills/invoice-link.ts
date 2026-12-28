import type { BillInvoiceLink } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import { notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { signDownload } from '@/modules/files/files.records'
import { BILL_TARGET } from './approvals-keys'
import { inCompanies } from './scope'

// The bill page's invoice download (Finance slice 8 plan §7, §12 tester notes): a 5-minute link to
// the vendor's PDF or photo, always an attachment (it came from outside and isn't scanned,
// decision 0025), named by the bill and invoice numbers, never the vendor's file name. Finance
// view in the router; the bill in the caller's companies here, since signDownload checks only the
// purpose and the organization. Audited in the same transaction; the link itself never is.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'user' | 'storage'>

export async function billInvoiceLink(ctx: Ctx, billId: string): Promise<BillInvoiceLink> {
  return ctx.db.transaction(async (tx) => {
    const result = await tx.execute<{
      id: string
      number: string
      entity_id: string
      invoice_number: string
      file_id: string | null
    }>(sql`
      select b.id, b.number, b.entity_id, b.invoice_number, b.invoice_file_id as file_id
      from vendor_bills b
      where b.organization_id = ${ctx.organizationId} and b.id = ${billId}
        and ${inCompanies(ctx.member, sql`b.entity_id`)}
    `)
    const b = result.rows[0]
    if (!b?.file_id) throw notFound()
    const name = `${b.number} · ${b.invoice_number.replace(/[^\w .-]/g, '-')}`
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'finance.bill.invoice_link_issued',
      actor: actorOf(ctx),
      target: { type: BILL_TARGET, id: b.id, label: b.number },
      metadata: { entityId: b.entity_id },
    })
    const link = await signDownload({ ...ctx, db: tx }, b.file_id, {
      purpose: 'vendor_invoice',
      disposition: 'attachment',
      filename: name,
    })
    return { ...link, fileName: name }
  })
}
