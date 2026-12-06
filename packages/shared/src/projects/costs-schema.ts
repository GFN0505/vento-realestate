import { z } from 'zod'
import { approvalReason } from '../approvals/outcome'
import { money } from '../common/money'
import { id, isoDate, paginated, paginationInput, quantity } from '../common/schemas'
import {
  HIDDEN_CHARACTERS_IN_TEXT_MESSAGE,
  HIDDEN_CHARACTERS_MESSAGE,
  hasHiddenCharacters,
  hasHiddenCharactersInText,
} from '../common/text'
import { PROJECT_PHASES } from './catalog'
import {
  BASELINE_TRIGGERS,
  BOQ_CHANGE_KINDS,
  BOQ_PAGE_SIZE,
  COSTS_FROM,
  isAmountTooLarge,
  MATERIAL_GROUPS,
  RATE_SOURCES,
  SUPERSEDE_REASON_MAX,
  SUPERSEDE_REASON_MIN,
} from './costs-catalog'
import { lagosTodayIso } from './days'

// Projects & site slice 3 (plan §5): material rates, the BoQ and budget vs actual. Inputs are
// strict and their messages are the form's; outputs carry money as 2-dp strings.

export const materialGroup = z.enum(MATERIAL_GROUPS)
export const rateSource = z.enum(RATE_SOURCES)

const noHidden = (v: string) => !hasHiddenCharacters(v)

/** One-line text with a length range and the form's words. */
const line = (min: number, max: number, empty: string) =>
  z
    .string()
    .trim()
    .min(min, { message: empty })
    .max(max, { message: `Use ${max} characters or fewer` })
    .refine(noHidden, { message: HIDDEN_CHARACTERS_MESSAGE })

/** Optional one-line text: blank becomes null. */
const optionalLine = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { message: `Use ${max} characters or fewer` })
    .refine(noHidden, { message: HIDDEN_CHARACTERS_MESSAGE })
    .transform((v) => (v === '' ? null : v))
    .nullish()

/** Optional free text (may hold line breaks): blank becomes null. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { message: `Use ${max} characters or fewer` })
    .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })
    .transform((v) => (v === '' ? null : v))
    .nullish()

export const materialName = line(2, 80, 'Enter a material name of at least 2 characters')
export const unitText = line(1, 16, 'Enter a unit, e.g. bag or tonne')

/** More than 0, to 3 decimals. */
export const boqQuantity = quantity.refine((v) => v !== '0.000', {
  message: 'Enter a quantity above 0',
})

/** A quote or price: more than 0. */
export const positiveRate = money.refine((v) => v !== '0.00', { message: 'Enter a rate above 0' })

const expectedVersion = z.number().int().min(1)

// Materials ---------------------------------------------------------------------------------

export const createMaterialInput = z.strictObject({
  name: materialName,
  unit: unitText,
  group: materialGroup,
})
export type CreateMaterialInput = z.input<typeof createMaterialInput>

export const updateMaterialInput = z.strictObject({
  id,
  expectedVersion,
  name: materialName.optional(),
  unit: unitText.optional(),
  group: materialGroup.optional(),
})
export type UpdateMaterialInput = z.input<typeof updateMaterialInput>

export const listMaterialsInput = paginationInput.extend({
  search: z.string().trim().max(80).optional(),
  group: materialGroup.optional(),
  /** true: only archived materials (the Archived chip). */
  archived: z.boolean().default(false),
})

export const materialOptionsInput = paginationInput.extend({
  search: z.string().trim().max(80).optional(),
  /** Only materials in this unit (the BoQ item sheet). */
  unit: z.string().trim().max(16).optional(),
})

// Rates -------------------------------------------------------------------------------------

export const addRateInput = z.strictObject({
  materialId: id,
  rate: positiveRate,
  /** On or before today in Lagos; the server checks again with its own clock. */
  rateOn: isoDate.refine((v) => v <= lagosTodayIso(), {
    message: 'Enter a date on or before today.',
  }),
  /** With a supplier it's a quote; without, a price you've checked yourself ("Entered"). */
  supplierName: z
    .string()
    .trim()
    .max(120, { message: 'Use 120 characters or fewer' })
    .refine(noHidden, { message: HIDDEN_CHARACTERS_MESSAGE })
    .refine((v) => v === '' || v.length >= 2, { message: 'Enter at least 2 characters' })
    .transform((v) => (v === '' ? null : v))
    .nullish(),
  /**
   * A vendor from the vendors list (slice 4, `projects.procurement`): the quote is theirs and its
   * supplier is their name, whatever `supplierName` says.
   */
  vendorId: id.optional(),
  note: optionalText(300),
})
export type AddRateInput = z.input<typeof addRateInput>

export const withdrawRateInput = z.strictObject({
  id,
  reason: z
    .string()
    .trim()
    .min(3, { message: 'Say why, e.g. typed 98,000 for 9,800' })
    .max(300, { message: 'Use 300 characters or fewer' })
    .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE }),
})

export const listRatesInput = paginationInput.extend({ materialId: id })

// BoQ ---------------------------------------------------------------------------------------

const boqFields = {
  description: line(2, 500, 'Describe the item in at least 2 characters'),
  specification: optionalText(500),
  unit: unitText,
  quantity: boqQuantity,
  /** ₦0 is allowed: a rate-only item. */
  rate: money,
  materialId: id.nullish(),
  areaId: id.nullish(),
  itemRef: optionalLine(20),
  section: optionalLine(120),
}

const AMOUNT_TOO_LARGE = 'Quantity × rate is too large. Check both.'

/**
 * On a project whose original budget is kept, a change that moves money waits for approval
 * (decision 0038). `reason` is the approver's **Why?**: asked (BAD_REQUEST `reason_required`)
 * only when a rule applies. `changeId` is made on the phone, so a retried add finds the request
 * already waiting instead of asking twice.
 */
const changeFields = { reason: approvalReason.optional() }

export const addBoqItemInput = z
  .strictObject({
    projectId: id,
    phaseId: id,
    ...boqFields,
    /** Any UUID, as the diary's `clientId`. */
    changeId: z.uuid().optional(),
    ...changeFields,
  })
  .refine((v) => !isAmountTooLarge(v.quantity, v.rate), {
    path: ['rate'],
    message: AMOUNT_TOO_LARGE,
  })
export type AddBoqItemInput = z.input<typeof addBoqItemInput>

/** Only the fields sent change; null clears an optional one. */
export const updateBoqItemInput = z
  .strictObject({
    id,
    expectedVersion,
    phaseId: id.optional(),
    description: boqFields.description.optional(),
    specification: boqFields.specification,
    unit: unitText.optional(),
    quantity: boqQuantity.optional(),
    rate: money.optional(),
    materialId: boqFields.materialId,
    areaId: boqFields.areaId,
    itemRef: boqFields.itemRef,
    section: boqFields.section,
    ...changeFields,
  })
  .refine((v) => !v.quantity || !v.rate || !isAmountTooLarge(v.quantity, v.rate), {
    path: ['rate'],
    message: AMOUNT_TOO_LARGE,
  })
export type UpdateBoqItemInput = z.input<typeof updateBoqItemInput>

export const removeBoqItemInput = z.strictObject({ id, expectedVersion, ...changeFields })

export const listBoqInput = paginationInput.extend({
  projectId: id,
  phaseId: id.optional(),
  search: z.string().trim().max(80).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).default(BOQ_PAGE_SIZE),
})

// Budget ------------------------------------------------------------------------------------

export const budgetInput = z.strictObject({ projectId: id })

export const baselineBudgetInput = z.strictObject({
  projectId: id,
  /** The total the page showed: if the BoQ moved since, the keep is refused as stale. */
  expectedTotal: money,
})

/** Supersede original budget (owners only, decision 0038): the BoQ as it is now becomes the original. */
export const supersedeBudgetInput = z.strictObject({
  projectId: id,
  /** The total the dialog showed: if the BoQ moved since, it's refused as stale. */
  expectedTotal: money,
  /**
   * Each phase's budget as the dialog showed it: money moved between phases at the same total
   * is refused as stale too (review 9).
   */
  expectedPhases: z
    .array(z.strictObject({ phaseId: id, budget: money }))
    .max(PROJECT_PHASES.length),
  reason: z
    .string()
    .trim()
    .min(SUPERSEDE_REASON_MIN, {
      message: `Say why in at least ${SUPERSEDE_REASON_MIN} characters, e.g. the QS's revised BoQ was signed`,
    })
    .max(SUPERSEDE_REASON_MAX, { message: `Use ${SUPERSEDE_REASON_MAX} characters or fewer` })
    .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE }),
})
export type SupersedeBudgetInput = z.input<typeof supersedeBudgetInput>

// ---------------------------------------------------------------------------------------------
// Outputs

const moneyText = z.string().regex(/^\d{1,12}\.\d{2}$/)
const signedMoneyText = z.string().regex(/^-?\d{1,12}\.\d{2}$/)
const quantityText = z.string().regex(/^\d{1,11}\.\d{3}$/)
/** Worked-out display figures (at today's rates, effect): uncapped, never stored. */
const displayMoneyText = z.string().regex(/^-?\d+\.\d{2}$/)
const displayQuantityText = z.string().regex(/^\d+\.\d{3}$/)
/** "13.9", "-4.0": a change in %, 1 decimal. */
const percentChange = z.string().regex(/^-?\d+\.\d$/)
const phaseKey = z.enum(PROJECT_PHASES)

export const latestRate = z.object({
  rate: moneyText,
  rateOn: isoDate,
  source: rateSource,
  supplierName: z.string().nullable(),
})

export const materialRow = z.object({
  id,
  name: z.string(),
  unit: z.string(),
  group: materialGroup,
  /** The newest non-withdrawn rate by date, then entry. */
  latest: latestRate.nullable(),
  /** Quantity-weighted average rate of linked items on open projects in the viewer's scope. */
  boqRate: moneyText.nullable(),
  /** Latest vs the BoQ rate, in %. */
  vsBoqPercent: percentChange.nullable(),
  /** The last 6 months, oldest first, at most 12 points. */
  history: z.array(z.object({ on: isoDate, rate: moneyText })),
  archivedAt: z.iso.datetime().nullable(),
})
export type MaterialRow = z.infer<typeof materialRow>

export const materialDetail = materialRow.extend({
  version: z.number().int().min(1),
  /** Open projects in the viewer's scope with items linked to it. */
  effect: z.array(
    z.object({
      projectId: id,
      projectName: z.string(),
      quantity: displayQuantityText,
      boqAmount: displayMoneyText,
      /** null without a latest rate. */
      atTodayRates: displayMoneyText.nullable(),
      /** At today's rates − BoQ amount; null without a latest rate. */
      difference: displayMoneyText.nullable(),
    }),
  ),
  can: z.object({ edit: z.boolean(), archive: z.boolean() }),
})
export type MaterialDetail = z.infer<typeof materialDetail>

export const materialOption = z.object({
  id,
  name: z.string(),
  unit: z.string(),
  group: materialGroup,
  latest: z.object({ rate: moneyText, rateOn: isoDate }).nullable(),
})

export const rateRow = z.object({
  id,
  rate: moneyText,
  currency: z.literal('NGN'),
  rateOn: isoDate,
  source: rateSource,
  supplierName: z.string().nullable(),
  /** The vendor the quote came from (slice 4); null for typed suppliers or without procurement. */
  vendor: z.object({ id, name: z.string() }).nullable(),
  /**
   * The PO whose approval added a `po` rate ("PO-0007"); null for other sources, without
   * procurement, or when the PO's project is outside the viewer's scope.
   */
  purchaseOrder: z.object({ id, reference: z.string() }).nullable(),
  note: z.string().nullable(),
  enteredBy: z.object({ name: z.string() }),
  createdAt: z.iso.datetime(),
  withdrawn: z.object({ reason: z.string(), byName: z.string(), at: z.iso.datetime() }).nullable(),
})
export type RateRow = z.infer<typeof rateRow>

export const boqItemRow = z.object({
  id,
  phaseId: id,
  itemRef: z.string().nullable(),
  section: z.string().nullable(),
  description: z.string(),
  specification: z.string().nullable(),
  unit: z.string(),
  quantity: quantityText,
  rate: moneyText,
  amount: moneyText,
  material: z
    .object({
      id,
      name: z.string(),
      latest: z.object({ rate: moneyText, rateOn: isoDate }).nullable(),
      /** Latest vs this item's rate, in % ("↑ 13.9% since BoQ"). */
      changePercent: percentChange.nullable(),
    })
    .nullable(),
  area: z.object({ id, name: z.string() }).nullable(),
  /** The import that added it; null for items added by hand. */
  importJobId: id.nullable(),
  /**
   * Slice 4: goods accepted against it (not reversed) and that as a % of its quantity; null
   * without purchasing.
   */
  used: z.object({ quantity: displayQuantityText, percent: z.string() }).nullable(),
  version: z.number().int().min(1),
})
export type BoqItemRow = z.infer<typeof boqItemRow>

/** A BoQ change waiting for approval on the project (decision 0038), for its strip and row. */
export const boqPendingChange = z.object({
  requestId: id,
  kind: z.enum(BOQ_CHANGE_KINDS),
  /** The item's description, or the import's file name. */
  description: z.string(),
  /** The item's phase (for an edit, where it is now); null for an import or its Undo. */
  phaseId: id.nullable(),
  /** The item an edit or removal is about; null for an add, an import or its Undo. */
  itemId: id.nullable(),
  /**
   * The import an import or its Undo is about. A waiting import's job is its maker's (and its
   * approvers', who may read its rows); anyone else gets null (security L6).
   */
  jobId: id.nullable(),
  /** The money it moves. */
  amount: moneyText,
  /**
   * What it does to the budget, signed: new minus old amount for an edit, + for an add or an
   * import, − for a removal or an Undo ("-10900000.00").
   */
  delta: z.string().regex(/^-?\d{1,12}\.\d{2}$/),
  /**
   * An edit's main money change, as the approver reads it: "Rate ₦8,600 → ₦9,800", "Quantity
   * 18,400 bag → 18,400 tonne", with "and 1 more" when other fields change too. null for the
   * other kinds.
   */
  line: z.string().nullable(),
  /** Who decides it now: "Olumide Bankole", or the step's roles ("Owner or Admin"). */
  waitingOn: z.string(),
  /** The viewer asked for it, so **Cancel request** shows. */
  mine: z.boolean(),
})
export type BoqPendingChange = z.infer<typeof boqPendingChange>

export const boqSummary = z.object({
  total: moneyText,
  /** null until the original budget is kept. */
  originalTotal: moneyText.nullable(),
  baselinedAt: z.iso.datetime().nullable(),
  /** Σ (latest − BoQ rate) × quantity over linked items; shown, never applied. */
  atTodayRates: displayMoneyText,
  /** Catalog order, every present phase. */
  phases: z.array(
    z.object({
      phaseId: id,
      phase: phaseKey,
      budget: moneyText,
      originalBudget: moneyText.nullable(),
      itemCount: z.number().int().min(0),
      atTodayRates: displayMoneyText,
    }),
  ),
  itemCount: z.number().int().min(0),
  /** Changes waiting for approval, oldest first (decision 0038), at most 50. */
  pending: z.array(boqPendingChange),
  /** Every change waiting on the project; more than `pending.length` when the list is cut. */
  pendingTotal: z.number().int().min(0),
})
export type BoqSummary = z.infer<typeof boqSummary>

export const boqListOutput = paginated(boqItemRow).extend({ summary: boqSummary })
export type BoqListOutput = z.infer<typeof boqListOutput>

/** A change sent for approval instead of made (decision 0038); null when it ran. */
export const boqWaiting = z.object({
  requestId: id,
  /** Who decides it now: "Olumide Bankole", or the step's roles ("Owner or Admin"). */
  waitingOn: z.string(),
  /** "Sent to Olumide Bankole for approval". */
  notice: z.string(),
})
export type BoqWaiting = z.infer<typeof boqWaiting>

/** Edit item: the item as it is now (unchanged while the edit waits). */
export const boqWriteOutput = z.object({
  item: boqItemRow,
  summary: boqSummary,
  waiting: boqWaiting.nullable(),
})

/** Add item: no item yet while the add waits (it shows in the phase's pending strip). */
export const boqAddOutput = z.object({
  item: boqItemRow.nullable(),
  summary: boqSummary,
  waiting: boqWaiting.nullable(),
})

/** What the web's Undo sends back to addItem. */
export const removedBoqItem = z.object({
  projectId: id,
  phaseId: id,
  description: z.string(),
  specification: z.string().nullable(),
  unit: z.string(),
  quantity: quantityText,
  rate: moneyText,
  materialId: id.nullable(),
  areaId: id.nullable(),
  itemRef: z.string().nullable(),
  section: z.string().nullable(),
})

/** Remove item: `removed` (what Undo sends back) is null while the removal waits. */
export const boqRemoveOutput = z.object({
  summary: boqSummary,
  removed: removedBoqItem.nullable(),
  waiting: boqWaiting.nullable(),
})

const overByShape = z.object({ amount: moneyText, percent: percentChange.nullable() }).nullable()

const budgetFigures = {
  budget: moneyText,
  /** null until the original budget is kept. */
  originalBudget: moneyText.nullable(),
  /** Approved PO lines not yet received (₦0 until purchasing, `costsFrom`). */
  committed: moneyText,
  /** Goods received at PO rate (₦0 until purchasing). */
  actual: moneyText,
  spent: moneyText,
  /** Budget − spent; negative once over. */
  remaining: signedMoneyText,
  /** Spent ÷ budget, 1 decimal; null for a budget of 0. */
  usedPercent: z
    .string()
    .regex(/^\d+\.\d$/)
    .nullable(),
  /** Only when over ("₦28,000,000 over · +5.1%"). */
  overBy: overByShape,
}

/** What a version of the original budget kept per phase (`budget_baselines.phases`). */
export const baselinePhases = z.array(z.object({ phaseId: id, phase: phaseKey, budget: moneyText }))
export type BaselinePhases = z.infer<typeof baselinePhases>

/** One version of the original budget, for the history (decision 0038). */
export const budgetBaseline = z.object({
  version: z.number().int().min(1),
  trigger: z.enum(BASELINE_TRIGGERS),
  total: moneyText,
  /** Only a superseding version has one. */
  reason: z.string().nullable(),
  by: z.object({ name: z.string() }),
  at: z.iso.datetime(),
})
export type BudgetBaseline = z.infer<typeof budgetBaseline>

export const budgetView = z.object({
  phases: z.array(z.object({ phaseId: id, phase: phaseKey, ...budgetFigures })),
  totals: z.object(budgetFigures),
  /** When and by whom the current version of the original budget was kept. */
  baselinedAt: z.iso.datetime().nullable(),
  baselinedBy: z.object({ name: z.string() }).nullable(),
  /** Keep as original budget is offered: in construction or later, not kept, a BoQ above ₦0. */
  canBaseline: z.boolean(),
  costsFrom: z.enum(COSTS_FROM),
  /** Every version, newest first; empty until the original budget is kept. */
  baselines: z.array(budgetBaseline),
  /** Supersede original budget is offered: an owner who can edit projects, on a kept, writable project. */
  canSupersede: z.boolean(),
})
export type BudgetView = z.infer<typeof budgetView>
