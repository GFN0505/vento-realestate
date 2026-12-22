import {
  type DepositInput,
  type ScheduleChargeInput,
  type ScheduleInputParsed,
  scheduleInput,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { paymentPlanTemplates } from '@/db/schema'
import { badRequest, conflict, notFound } from '@/lib/errors'
import { loadProject } from '@/modules/projects/project-access'
import { offeredOn, type TemplateRecord } from './plans-read'

// The plan a sale uses (decision 0042, code review): Sales' create reads the template here, in
// its own transaction, and builds the schedule from the stored template's values, never from
// what the browser sent. The preview may take client values; creating a subscription may not.

/**
 * The template for a new sale on a project, held `FOR SHARE` until the sale commits (so it can't
 * be retired, edited or deleted under it): NOT_FOUND unless it's this organization's, the project
 * is in the member's scope and the template is offered there; CONFLICT `template_retired` when
 * it was retired since the plan step loaded.
 */
export async function templateForSale(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  projectId: string,
  templateId: string,
): Promise<TemplateRecord> {
  const project = await loadProject(tx, ctx, projectId)
  const [template] = await tx
    .select()
    .from(paymentPlanTemplates)
    .where(
      and(
        eq(paymentPlanTemplates.organizationId, ctx.organizationId),
        eq(paymentPlanTemplates.id, templateId),
      ),
    )
    .for('share')
  if (!template) throw notFound()
  if (template.retiredAt) {
    throw conflict(
      'template_retired',
      `${template.name} was retired a moment ago. Pick another plan and create again.`,
    )
  }
  const [offered] = await tx
    .select({ id: paymentPlanTemplates.id })
    .from(paymentPlanTemplates)
    .where(and(offeredOn(ctx.organizationId, project.id), eq(paymentPlanTemplates.id, template.id)))
  if (!offered) throw notFound(`${template.name} isn't offered on ${project.name}.`)
  return template
}

/** What the sale chose within the plan: everything but the template's own limits. */
export type SaleChoices = {
  /** After discount and the plan's price change (Sales works it out with the template's %). */
  contractPrice: string
  currency: ScheduleInputParsed['currency']
  ngnRate?: string | null
  deposit: DepositInput
  months: number
  depositDueOn: string
  firstInstalmentOn?: string | null
  charges: ScheduleChargeInput[]
}

/**
 * The schedule input for a sale: the deposit minimum and months cap come from the stored
 * template, never from the client, and the price change Sales must apply is returned beside it.
 * Parsed with the shared schema, so the same rules (and the date window) hold; a refusal is
 * BAD_REQUEST with the schema's words.
 */
export function saleScheduleInput(
  template: Pick<TemplateRecord, 'depositMinPercent' | 'maxMonths' | 'priceChangePercent'>,
  choices: SaleChoices,
): { input: ScheduleInputParsed; priceChangePercent: string } {
  const parsed = scheduleInput.safeParse({
    ...choices,
    depositMinPercent: template.depositMinPercent,
    maxMonths: template.maxMonths,
  })
  if (!parsed.success) {
    throw badRequest('schedule_invalid', parsed.error.issues[0]?.message ?? 'Check the plan.')
  }
  return { input: parsed.data, priceChangePercent: template.priceChangePercent }
}
