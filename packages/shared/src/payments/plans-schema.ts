import { z } from 'zod'
import { Decimal } from '../common/decimal'
import { id, paginationInput } from '../common/schemas'
import { HIDDEN_CHARACTERS_MESSAGE, hasHiddenCharacters } from '../common/text'
import {
  MAX_PLAN_MONTHS,
  MAX_PRICE_CHANGE_PERCENT,
  MIN_PRICE_CHANGE_PERCENT,
  TEMPLATE_NAME_MAX,
  TEMPLATE_NAME_MIN,
} from './catalog'
import { depositMinPercent } from './schedule-schema'

// Payment plan templates (spec *Payment plan template*, plan §2 and §5). Organization-wide;
// Settings edit with every company changes them, Sales view reads them.

const name = z
  .string()
  .trim()
  .min(TEMPLATE_NAME_MIN, { message: 'Enter a name, like 24 months' })
  .max(TEMPLATE_NAME_MAX, { message: `Use ${TEMPLATE_NAME_MAX} characters or fewer` })
  .refine((v) => !hasHiddenCharacters(v), { message: HIDDEN_CHARACTERS_MESSAGE })

/** −20 to +30 with up to 2 decimals, as numeric(5,2) text: "-5" → "-5.00". */
export const planPriceChangePercent = z
  .string()
  .trim()
  .regex(/^[-+]?\d{1,2}(\.\d{1,2})?$/, { message: 'Enter a percentage, like 12 or -5' })
  .transform((v) => new Decimal(v).toFixed(2))
  .refine(
    (v) =>
      new Decimal(v).gte(MIN_PRICE_CHANGE_PERCENT) && new Decimal(v).lte(MAX_PRICE_CHANGE_PERCENT),
    { message: `Enter from ${MIN_PRICE_CHANGE_PERCENT}% to +${MAX_PRICE_CHANGE_PERCENT}%` },
  )
  // "-0.00" would read as a change; store it as 0.
  .transform((v) => (new Decimal(v).isZero() ? '0.00' : v))

const maxMonths = z
  .number()
  .int({ message: 'Enter whole months' })
  .min(0, { message: 'Enter 0 or more months' })
  .max(MAX_PLAN_MONTHS, { message: `Enter ${MAX_PLAN_MONTHS} months or fewer` })

/** All projects, or the chosen ones (at least one). */
export const templateProjects = z.union([
  z.literal('all'),
  z
    .array(id)
    .min(1, { message: 'Choose at least one project, or All projects' })
    .max(200, { message: 'Choose up to 200 projects, or All projects' }),
])

const templateFields = z.strictObject({
  name,
  depositMinPercent,
  maxMonths,
  priceChangePercent: planPriceChangePercent.default('0.00'),
  projectIds: templateProjects.default('all'),
  isDefault: z.boolean().default(false),
})

const OUTRIGHT_MESSAGE =
  '0 months and a 100% deposit makes an outright plan. Set the deposit to 100%.'

const outrightRule = <T extends { maxMonths: number; depositMinPercent: string }>(v: T) =>
  v.maxMonths > 0 || new Decimal(v.depositMinPercent).eq(100)

export const createPlanTemplateInput = templateFields.refine(outrightRule, {
  path: ['depositMinPercent'],
  message: OUTRIGHT_MESSAGE,
})

/** Replaces the template whole; the version must be the one loaded. */
export const updatePlanTemplateInput = templateFields
  .extend({ id, expectedVersion: z.number().int().min(1) })
  .refine(outrightRule, { path: ['depositMinPercent'], message: OUTRIGHT_MESSAGE })

export const PLAN_TEMPLATE_STATUSES = ['live', 'retired'] as const
export type PlanTemplateStatus = (typeof PLAN_TEMPLATE_STATUSES)[number]

export const listPlanTemplatesInput = paginationInput.extend({
  status: z.enum(PLAN_TEMPLATE_STATUSES).default('live'),
})

export const planTemplateById = z.strictObject({ id })
export const planTemplatesForProjectInput = z.strictObject({ projectId: id })

// Outputs -------------------------------------------------------------------------------------

const percentStored = z.string().regex(/^-?\d{1,3}\.\d{2}$/)

export const planTemplateProject = z.object({ id, name: z.string() })

export const planTemplateRow = z.object({
  id,
  name: z.string(),
  /** "30.00". */
  depositMinPercent: percentStored,
  maxMonths: z.number().int().min(0),
  /** "-5.00", "0.00", "12.00". */
  priceChangePercent: percentStored,
  allProjects: z.boolean(),
  /** The chosen projects the viewer may see, A–Z (empty with all projects). */
  projects: z.array(planTemplateProject),
  /** Chosen projects outside the viewer's companies or projects: counted, never named. */
  hiddenProjects: z.number().int().min(0),
  isDefault: z.boolean(),
  retiredAt: z.iso.datetime().nullable(),
  /** Subscriptions that used it ("In use · 33"); 0 until Sales slice 3 records any. */
  inUse: z.number().int().min(0),
  version: z.number().int().min(1),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
export type PlanTemplateRow = z.infer<typeof planTemplateRow>

export const planTemplateList = z.object({
  items: z.array(planTemplateRow),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
  total: z.number().int().min(0),
  /** Settings edit with every company: Owner and Admin by default. */
  can: z.object({ edit: z.boolean() }),
})
export type PlanTemplateList = z.infer<typeof planTemplateList>

/** What Sales copies onto a subscription when it's created (decision 0042). */
export const offeredPlanTemplate = planTemplateRow.pick({
  id: true,
  name: true,
  depositMinPercent: true,
  maxMonths: true,
  priceChangePercent: true,
  isDefault: true,
  version: true,
})
export type OfferedPlanTemplate = z.infer<typeof offeredPlanTemplate>

export const planTemplatesForProject = z.object({
  /** Live templates offered on the project, A–Z. */
  templates: z.array(offeredPlanTemplate),
  /** The default when it's offered, else the first by name; null when none is offered. */
  defaultId: id.nullable(),
})
export type PlanTemplatesForProject = z.infer<typeof planTemplatesForProject>
