import {
  type ApplicationFormPreview,
  type ApplicationValues,
  type applicationFormDraft,
  lagosTodayIso,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { entities } from '@/db/schema'
import { loadLogo } from '@/documents/pdf/brand'
import { paletteOf } from '@/documents/price-sheet-view'
import { forbidden } from '@/lib/errors'
import { brandFor } from '@/modules/branding/brand-for'
import { renderFormPage } from '@/public/application-html'
import { dataUriLogo } from '../price-sheet-render'
import { canEditForm, companyOf, optionsFor, snapshotOf } from './form-options.service'
import { countryOptions } from './public-model'

// The settings page's Preview (plan §4, design §7): the public page's own renderer over the
// draft's questions, intro and declaration (documents.edit), or the saved form's when there's no
// draft (anyone who sees the form: the read-only page previews what prospects get). The long form
// with no script, filled with specimen answers so the fields read as they will. For a sandboxed
// iframe: every value is escaped (the intro and declaration are typed by staff), and the logo is a
// data URI.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'storage'>

type Input = { entityId: string; draft?: z.output<typeof applicationFormDraft> | undefined }

/** What a prospect might type: fictional, never a real person's details. */
const SPECIMEN: ApplicationValues = {
  kind: 'individual',
  name: 'Adaeze Okonkwo',
  phoneCode: '44',
  phone: '7911 123456',
  email: 'adaeze@example.com',
  country: 'GB',
  address: '22 Stanmore Road, London',
  idType: 'passport',
  idIssuingCountry: 'NG',
  idExpiresOn: '2030-03-03',
  occupation: 'Architect',
  sourceOfFunds: 'employment',
  pep: 'no',
}

const SPECIMEN_INTEREST = {
  types: [{ value: 'type:specimen', label: '3-bedroom terrace' }],
  units: [{ value: 'unit:specimen', label: 'A-14 · 3-bedroom terrace' }],
  plans: [{ value: 'plan:specimen', label: '24 months' }],
}

export async function previewApplicationForm(
  ctx: Ctx,
  input: Input,
): Promise<ApplicationFormPreview> {
  const company = await companyOf(ctx.db, ctx, input.entityId)
  // A draft is a change in the making: only someone who could save it may render it.
  if (input.draft && !canEditForm(ctx, company.id)) {
    throw forbidden(
      'permission',
      'Only people who can change documents for this company can preview its form.',
    )
  }
  const [brand, [facts], options] = await Promise.all([
    brandFor(ctx.db, ctx.organizationId, company.id),
    ctx.db
      .select({ rcNumber: entities.rcNumber })
      .from(entities)
      .where(and(eq(entities.organizationId, ctx.organizationId), eq(entities.id, company.id))),
    input.draft
      ? { ...input.draft, version: 0 }
      : optionsFor(ctx.db, ctx.organizationId, company.id),
  ])
  const logo = dataUriLogo(
    await loadLogo(ctx.db, ctx.storage, ctx.organizationId, brand.logoFileId),
  )
  const rc = facts?.rcNumber ? ` · RC ${facts.rcNumber.replace(/^RC\s*/i, '')}` : ''
  const html = renderFormPage({
    // The iframe is sandboxed and runs no script; the page's CSS still carries a nonce.
    nonce: 'preview',
    company: company.name,
    footer: `${company.name}${rc}`,
    projectName: 'Your project',
    palette: paletteOf(brand.colours),
    tagline: brand.tagline,
    logo,
    form: snapshotOf(options),
    email: brand.contact?.email ?? null,
    interest: SPECIMEN_INTEREST,
    chosen: null,
    sourceOfFunds: true,
    countries: countryOptions(),
    today: lagosTodayIso(),
    values: SPECIMEN,
    errors: {},
    notice: null,
    script: false,
  })
  return { html }
}
