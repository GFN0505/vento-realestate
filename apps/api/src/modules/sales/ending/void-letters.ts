import type { SalesDocumentVoidReason } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { salesDocuments } from '@/db/schema'
import { recordAudit } from '@/modules/audit/audit.service'
import type { SeamCtx } from '@/modules/payments/seam'
import { LETTER_KINDS } from '../letter-kinds'

// Voids every issued letter of a sale (offer and allocation letters alike), one audit event each:
// a lapse (`lapsed`) or an ending (`ended`). Superseded versions stay superseded. The "Void"
// re-render is drawn on the first download, as for any void letter. The caller holds the sale.

export type LetterSale = { id: string; projectId: string; entityId: string; unitId: string }

export async function voidLetters(
  tx: DbOrTx,
  ctx: SeamCtx,
  sale: LetterSale,
  reason: SalesDocumentVoidReason,
): Promise<number> {
  const voided = await tx
    .update(salesDocuments)
    .set({ status: 'void', voidedAt: sql`now()`, voidReason: reason, updatedAt: sql`now()` })
    .where(
      and(
        eq(salesDocuments.organizationId, ctx.organizationId),
        eq(salesDocuments.subscriptionId, sale.id),
        eq(salesDocuments.status, 'issued'),
      ),
    )
    .returning({
      id: salesDocuments.id,
      kind: salesDocuments.kind,
      number: salesDocuments.number,
      version: salesDocuments.version,
    })
  const meta = { projectId: sale.projectId, entityId: sale.entityId, unitId: sale.unitId }
  for (const d of voided) {
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.document.voided',
      actor: ctx.actor,
      target: { type: 'sales_document', id: d.id, label: LETTER_KINDS[d.kind].ref(d.number) },
      metadata: { ...meta, subscriptionId: sale.id, kind: d.kind, version: d.version, reason },
    })
  }
  return voided.length
}
