import type { GoodsPhotoLinksOutput } from '@vento/shared'
import { and, asc, eq } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { goodsReceiptPhotos, goodsReceipts, projects } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { signPhotoFiles } from './diary-photos'
import { projectScope, projectTarget } from './project-access'

// The receipt sheet's delivery-note photos. Links are only ever signed for the file ids stored on
// a receipt the member can reach through its project (never for a bare fileId the caller sends),
// and only for attached `delivery_note` files of this organization.

/** A photo is shown only when both its full image and its thumbnail could be signed. */
export async function goodsPhotoLinks(
  ctx: ServiceContext,
  receiptId: string,
): Promise<GoodsPhotoLinksOutput> {
  const [receipt] = await ctx.db
    .select({ projectId: projects.id, projectName: projects.name })
    .from(goodsReceipts)
    .innerJoin(
      projects,
      and(
        eq(projects.organizationId, goodsReceipts.organizationId),
        eq(projects.id, goodsReceipts.projectId),
      ),
    )
    .where(and(projectScope(ctx), eq(goodsReceipts.id, receiptId)))
  if (!receipt) throw notFound()
  const stored = await ctx.db
    .select({ fileId: goodsReceiptPhotos.fileId, thumbFileId: goodsReceiptPhotos.thumbFileId })
    .from(goodsReceiptPhotos)
    .where(
      and(
        eq(goodsReceiptPhotos.organizationId, ctx.organizationId),
        eq(goodsReceiptPhotos.receiptId, receiptId),
      ),
    )
    .orderBy(asc(goodsReceiptPhotos.position))
  const complete = (urls: ReadonlyMap<string, string>) =>
    stored.filter((p) => urls.has(p.fileId) && urls.has(p.thumbFileId))
  const links = await signPhotoFiles(
    ctx.db,
    ctx,
    stored.flatMap((p) => [p.fileId, p.thumbFileId]),
    {
      target: projectTarget({ id: receipt.projectId, name: receipt.projectName }),
      meta: { receiptId },
      count: (urls) => complete(urls).length,
    },
    'delivery_note',
  )
  const photos = complete(links.urls).map((p) => ({
    fileId: p.fileId,
    thumbUrl: links.urls.get(p.thumbFileId) ?? '',
    url: links.urls.get(p.fileId) ?? '',
  }))
  return { photos, expiresAt: photos.length ? links.expiresAt : null }
}
