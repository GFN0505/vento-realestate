import {
  type BrandingPreview,
  brandColours,
  type brandingPreviewInput,
  type PriceSheetModel,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { html } from 'hono/html'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { entities } from '@/db/schema'
import { loadLogo } from '@/documents/pdf/brand'
import { notFound } from '@/lib/errors'
import { dataUriLogo, sheetHtml } from '@/modules/sales/price-sheet-render'

// Branding's live preview (plan §5): a draft brand drawn on a specimen sheet and a letter
// heading, nothing stored. The specimen uses made-up homes, so the preview never shows a real
// project's prices to someone who only edits branding.

type Input = z.output<typeof brandingPreviewInput>

function specimen(organizationName: string, company: string, asAt: Date): PriceSheetModel {
  return {
    scope: 'project',
    state: 'ready',
    organizationName,
    company: { name: company, rcNumber: null },
    asAt: asAt.toISOString(),
    card: {
      name: 'Sample Gardens',
      location: 'Lekki, Lagos',
      available: 12,
      plans: ['Outright', '12 months', '24 months'],
      types: [
        {
          name: '3-bed terrace',
          finishState: 'semi_finished',
          minPrice: '85000000.00',
          maxPrice: '90000000.00',
          available: 8,
        },
        {
          name: '4-bed terrace',
          finishState: 'finished',
          minPrice: '98000000.00',
          maxPrice: '98000000.00',
          available: 4,
        },
        {
          name: '4-bed terrace with BQ',
          finishState: 'finished',
          minPrice: '105000000.00',
          maxPrice: '105000000.00',
          available: 0,
        },
      ],
    },
    contact: null,
  }
}

export async function previewBranding(ctx: ServiceContext, input: Input): Promise<BrandingPreview> {
  let company = ctx.organizationName
  if (input.entityId) {
    const reach = ctx.member.entityIds === null || ctx.member.entityIds.includes(input.entityId)
    const [row] = reach
      ? await ctx.db
          .select({ name: entities.name })
          .from(entities)
          .where(
            and(eq(entities.organizationId, ctx.organizationId), eq(entities.id, input.entityId)),
          )
      : []
    if (!row) throw notFound()
    company = row.name
  }
  const colours = brandColours(input.primary, input.accent)
  // The person's own upload shows before it's saved; anything else must be a kept logo.
  const logo = await loadLogo(ctx.db, ctx.storage, ctx.organizationId, input.logoFileId, {
    ownUploadBy: ctx.user.id,
  })
  // A company's own branding stands in its own name: the wordmark and the letter heading say it.
  const shownName = input.entityId ? company : ctx.organizationName
  const model = specimen(shownName, company, new Date())
  model.contact = {
    phone: input.phone,
    email: input.email,
    address: input.address,
    website: input.website,
    whatsapp: input.whatsapp,
    instagram: input.instagram,
    facebook: input.facebook,
    xHandle: input.xHandle,
    tiktok: input.tiktok,
  }
  const brand = { colours, tagline: input.tagline, logoFileId: input.logoFileId }
  const uri = dataUriLogo(logo)
  const mark = uri
    ? html`<img src="${uri.src}" alt="" style="max-height:32px;max-width:140px">`
    : html`<strong>${shownName}</strong>`
  return {
    sheetHtml: sheetHtml(model, brand, { nonce: 'preview', logo: uri, pdfHref: null }),
    letterHeadHtml: String(
      html`<div style="display:flex;align-items:center;gap:12px;padding:12px 0;border-bottom:3px solid ${colours.primary};font:14px/1.4 ui-sans-serif,system-ui,sans-serif;color:#15172B">${mark}<div><div style="font-weight:600">${shownName}</div></div></div>`,
    ),
    deepened: colours.primaryDeepened || colours.accentDeepened,
  }
}
