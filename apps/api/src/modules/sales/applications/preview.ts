import {
  type ApplicationFormPreview,
  type applicationFormDraft,
  applicationPrivacyNotice,
  applicationStepsFor,
  type FormSnapshot,
} from '@vento/shared'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { escapeHtml } from '@/email/escape'
import { forbidden } from '@/lib/errors'
import { brandFor } from '@/modules/branding/brand-for'
import { canEditForm, companyOf, snapshotOf } from './form-options.service'

// The settings page's Preview (plan §4, documents.edit): the form a draft would ask, as HTML for a
// sandboxed iframe. PR 1 draws a plain stub of the steps and fields from the same step list the
// public page uses (applicationStepsFor); PR 2 swaps in the public renderer with specimen values.
// Every value is escaped: the intro and declaration are typed by staff.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

type Input = { entityId: string; draft: z.output<typeof applicationFormDraft> }

/** The stub page: band, title, intro, each step's field labels, the declaration and the notice. */
export function stubFormHtml(
  company: string,
  colours: { primary: string; onPrimary: string },
  email: string | null,
  form: FormSnapshot,
): string {
  const steps = applicationStepsFor(form.questions)
    .map(
      (step, i) =>
        `<fieldset><legend>Step ${i + 1}: ${escapeHtml(step.title)}</legend>${step.fields
          .map((f) => `<p>${escapeHtml(f.label)}${f.optional ? ' (optional)' : ''}</p>`)
          .join('')}</fieldset>`,
    )
    .join('')
  const intro = form.intro ? `<p>${escapeHtml(form.intro)}</p>` : ''
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(company)} application</title><style>body{font-family:system-ui,sans-serif;margin:0;color:#15172B}header{background:${escapeHtml(colours.primary)};color:${escapeHtml(colours.onPrimary)};padding:16px}main{padding:16px;max-width:560px}fieldset{border:1px solid #E3E5F3;margin:12px 0}</style></head><body><header>${escapeHtml(company)} · Application to buy</header><main>${intro}<p>Have your ID ready. This takes about 5 minutes.</p>${steps}<p>${escapeHtml(form.declaration)}</p><p><small>${escapeHtml(applicationPrivacyNotice(company, email))}</small></p></main></body></html>`
}

export async function previewApplicationForm(
  ctx: Ctx,
  input: Input,
): Promise<ApplicationFormPreview> {
  const company = await companyOf(ctx.db, ctx, input.entityId)
  if (!canEditForm(ctx, company.id)) {
    throw forbidden(
      'permission',
      'Only people who can change documents for this company can preview its form.',
    )
  }
  const brand = await brandFor(ctx.db, ctx.organizationId, company.id)
  const form = snapshotOf({ ...input.draft, version: 0 })
  return {
    html: stubFormHtml(company.name, brand.colours, brand.contact?.email ?? null, form),
  }
}
