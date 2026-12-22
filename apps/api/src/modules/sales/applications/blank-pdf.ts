import type { applicationFormDraft } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { createElement } from 'react'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { entities } from '@/db/schema'
import { ApplicationFormDocument } from '@/documents/pdf/application-form'
import { loadLogo } from '@/documents/pdf/brand'
import { renderPdf } from '@/documents/pdf/render'
import { forbidden } from '@/lib/errors'
import { createSemaphore, type Semaphore } from '@/lib/semaphore'
import { brandFor } from '@/modules/branding/brand-for'
import { loadProject } from '@/modules/projects/project-access'
import { pdfLogo, renderUnderSlots } from '../price-sheet-render'
import { canEditForm, companyOf, optionsFor, snapshotOf } from './form-options.service'

// The blank application form PDF (plan §9): the company's saved options (or a draft from Settings),
// its live brand and logo, drawn now under the shared PDF slots. Never stored: it holds no
// personal data and no link.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'storage'>

type Draft = z.output<typeof applicationFormDraft>

const PDF = 'application/pdf'

/**
 * The application form PDFs' own cap, 2 at once (review L6): staff printing forms never take the
 * public price sheet's slots, and the other way round.
 */
export const APPLICATION_PDF_SLOTS: Semaphore = createSemaphore(2)

async function companyFacts(db: DbOrTx, organizationId: string, entityId: string) {
  const [row] = await db
    .select({
      name: entities.name,
      rcNumber: entities.rcNumber,
    })
    .from(entities)
    .where(and(eq(entities.organizationId, organizationId), eq(entities.id, entityId)))
  if (!row) throw new Error('companyFacts: the company in scope vanished')
  return row
}

async function draw(
  ctx: Ctx,
  entityId: string,
  projectName: string | null,
  draft: Draft | null,
): Promise<Uint8Array> {
  const [company, brand, saved] = await Promise.all([
    companyFacts(ctx.db, ctx.organizationId, entityId),
    brandFor(ctx.db, ctx.organizationId, entityId),
    draft ? null : optionsFor(ctx.db, ctx.organizationId, entityId),
  ])
  const options = draft ? { ...draft, version: 0 } : saved
  if (!options) throw new Error('draw: no options')
  const logo = await loadLogo(ctx.db, ctx.storage, ctx.organizationId, brand.logoFileId)
  return renderUnderSlots(
    ctx.organizationId,
    () =>
      renderPdf(
        createElement(ApplicationFormDocument, {
          company,
          colours: brand.colours,
          contact: {
            address: brand.contact?.address ?? null,
            phone: brand.contact?.phone ?? null,
            email: brand.contact?.email ?? null,
          },
          logo: pdfLogo(logo),
          projectName,
          form: snapshotOf(options),
        }),
      ),
    APPLICATION_PDF_SLOTS,
  )
}

/** sales.create: the Print form of a project (its company's saved form). NOT_FOUND outside scope. */
export async function blankProjectPdf(ctx: Ctx, projectId: string): Promise<File> {
  const project = await loadProject(ctx.db, ctx, projectId)
  const bytes = await draw(ctx, project.entityId, project.name, null)
  return new File([bytes], pdfFilename(`${project.name} application form.pdf`), { type: PDF })
}

/**
 * The saved form for anyone who sees it (sales.view, the company in reach), or the draft on the
 * settings page for someone who could save it (documents.edit with the whole company).
 */
export async function blankCompanyPdf(
  ctx: Ctx,
  input: { entityId: string; draft?: Draft | undefined },
): Promise<File> {
  const company = await companyOf(ctx.db, ctx, input.entityId)
  if (input.draft && !canEditForm(ctx, company.id)) {
    throw forbidden(
      'permission',
      'Only people who can change documents for this company can print a draft of its form.',
    )
  }
  const bytes = await draw(ctx, company.id, null, input.draft ?? null)
  return new File([bytes], pdfFilename(`${company.name} application form.pdf`), { type: PDF })
}

/** A safe download name: letters, numbers, spaces, dots, dashes (as the price sheet's). */
export function pdfFilename(name: string): string {
  return name.replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ')
}
