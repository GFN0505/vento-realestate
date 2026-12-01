import { Decimal } from '../common/decimal'
import { hasHiddenCharacters } from '../common/text'
import type { ImportProblem, ImportRowKind, ImportRowStatus } from '../import/schema'
import { PHASE_LABELS, PROJECT_PHASES, type ProjectPhase } from './catalog'
import { displayMoney, isAmountTooLarge, LUMP_SUM_UNIT, lineAmount } from './costs-catalog'

// The BoQ import's rules (plan §2, decision 0033), pure and shared: the browser's preview uses
// them to suggest, and the server runs them again on every row it stages, so nothing the
// browser worked out is trusted. Cells arrive as text, exactly as the spreadsheet showed them.

export const BOQ_IMPORT_FIELDS = [
  'description',
  'specification',
  'unit',
  'quantity',
  'rate',
  'amount',
  'phase',
  'itemRef',
  'material',
  'area',
] as const
export type BoqImportField = (typeof BOQ_IMPORT_FIELDS)[number]

export const BOQ_FIELD_LABELS: Record<BoqImportField, string> = {
  description: 'Description',
  specification: 'Specification',
  unit: 'Unit',
  quantity: 'Quantity',
  rate: 'Rate',
  amount: 'Amount',
  phase: 'Phase or bill section',
  itemRef: 'Item ref',
  material: 'Material',
  area: 'Area',
}

/** Headings QS files use, lower case, for the map step's suggestions. They grow from real files. */
export const BOQ_FIELD_SYNONYMS: Record<BoqImportField, readonly string[]> = {
  description: ['description', 'item description', 'description of work', 'particulars', 'work'],
  specification: ['specification', 'spec', 'specs', 'notes'],
  unit: ['unit', 'units', 'uom', 'unit of measure'],
  quantity: ['quantity', 'qty', 'qty.', 'quantities', 'no.'],
  rate: ['rate', 'unit rate', 'rate (₦)', 'rate (n)', 'price', 'unit price'],
  amount: ['amount', 'amount (₦)', 'amount (n)', 'total', 'sum', 'value', 'cost'],
  phase: ['phase', 'bill', 'section', 'bill section', 'element', 'trade'],
  itemRef: ['item', 'ref', 'item ref', 'item no', 'item no.', 's/n', 'no'],
  material: ['material', 'materials'],
  area: ['area', 'block', 'zone', 'location'],
}

export type BoqMapping = Partial<Record<BoqImportField, string>>

/**
 * The mapping needs a description, and an amount or a unit, quantity and rate; each column once.
 * Returns the end-user problem, or null.
 */
export function mappingProblem(mapping: BoqMapping): string | null {
  const columns = Object.values(mapping).filter(Boolean)
  if (new Set(columns).size !== columns.length) return 'Map each column to one field only.'
  if (!mapping.description) return 'Map a column to Description.'
  const priced = mapping.unit && mapping.quantity && mapping.rate
  if (!priced && !mapping.amount) {
    return 'Map Unit, Quantity and Rate, or map Amount.'
  }
  return null
}

/**
 * Bill headings to phases, first match wins in this order (MEP before external works, so
 * "Plumbing and drainage" is MEP; roofing before external works, so "Roof drainage" is roofing).
 * Whole words only: "waterproofing" isn't roofing and "door frames" isn't the frame.
 */
export const PHASE_KEYWORDS: readonly [ProjectPhase, readonly string[]][] = [
  ['handover', ['handover', 'hand-over', 'hand over', 'commissioning']],
  ['mep', ['electrical', 'plumbing', 'mechanical', 'm&e', 'm & e', 'mep']],
  ['roofing', ['roof', 'roofs', 'roofing']],
  ['external_works', ['external works', 'external', 'drainage', 'fence', 'fencing', 'paving']],
  ['finishing', ['finishes', 'finishing', 'painting', 'tiling']],
  ['superstructure', ['superstructure', 'frame', 'blockwork', 'columns']],
  ['substructure', ['substructure', 'foundation', 'foundations', 'footings']],
  [
    'site_prep',
    ['preliminaries', 'preliminary', 'site clearance', 'site preparation', 'clearance'],
  ],
]

const escapeRegExp = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** `word` as a whole word or phrase in `text` (letters and digits on neither side). */
const hasWord = (text: string, word: string) =>
  new RegExp(`(^|[^a-z0-9])${escapeRegExp(word)}([^a-z0-9]|$)`).test(text)

/** A bill heading or phase cell read as a phase: catalog labels and keys, then keywords. */
export function phaseFromSection(text: string | null | undefined): ProjectPhase | null {
  const t = (text ?? '').trim().toLowerCase()
  if (!t) return null
  for (const p of PROJECT_PHASES) {
    if (t === p || t === PHASE_LABELS[p].toLowerCase()) return p
  }
  for (const [phase, words] of PHASE_KEYWORDS) {
    if (words.some((w) => hasWord(t, w))) return phase
  }
  return null
}

export type ParsedNumber =
  | { ok: true; value: string; rounded: boolean }
  | { ok: false; reason: 'unreadable' | 'negative' | 'too_large' | 'ambiguous' }

/** Thousands commas in their places, then an optional point: "1,234,567.89". */
const GROUPED = /^\d{1,3}(,\d{3})+(\.\d+)?$/

function parseNumber(text: string, decimals: number, maxWhole: number): ParsedNumber | null {
  let t = text.trim()
  if (t === '') return null
  // "₦9,800.00", "N9,800", "NGN 9 800": the currency and spaces go.
  t = t.replace(/^(₦|ngn|n)\s*/i, '').replace(/[\s\u00a0]/g, '')
  // Accounting nil: a lone dash ("₦ -", "–") is zero.
  if (/^[-–—]$/.test(t))
    return { ok: true, value: new Decimal(0).toFixed(decimals), rounded: false }
  if (/^\(.*\)$/.test(t) || /^[-–—]/.test(t)) return { ok: false, reason: 'negative' }
  if (t.includes(',')) {
    // "1.234,56" (a decimal comma) or "9,8": which is the point can't be told, so never guess.
    if (!GROUPED.test(t))
      return { ok: false, reason: /^[\d.,]+$/.test(t) ? 'ambiguous' : 'unreadable' }
    t = t.replace(/,/g, '')
  }
  if (!/^\d+(\.\d+)?$/.test(t)) return { ok: false, reason: 'unreadable' }
  const d = new Decimal(t)
  const value = d.toDecimalPlaces(decimals)
  if (value.trunc().toFixed(0).length > maxWhole) return { ok: false, reason: 'too_large' }
  return { ok: true, value: value.toFixed(decimals), rounded: !value.eq(d) }
}

/** Money as the file shows it, to the kobo (rounded half up, `rounded` says so). Blank → null. */
export function parseMoneyText(text: string | null | undefined): ParsedNumber | null {
  return parseNumber(text ?? '', 2, 12)
}

/** A quantity, kept to 3 decimals. Blank → null. */
export function parseQuantityText(text: string | null | undefined): ParsedNumber | null {
  return parseNumber(text ?? '', 3, 11)
}

/**
 * A subtotal's words: "Total", "Sub-total", "Total carried to collection", "Total for Bill No. 2",
 * "Carried forward", "Brought forward", "To collection", "c/f". Not "Total station hire" or
 * "Refuse collection": total must stand alone or lead into one of these words.
 */
const SUBTOTAL_WORDS: readonly RegExp[] = [
  /^(sub-?\s?|grand\s+|page\s+|bill\s+|section\s+)?total(\s*[:–-].*|\s+(carried|for|of|this|to|bill|page|section|c\/f|b\/f)\b.*)?$/i,
  /\bcarried\s+(forward|over|to\s+(collection|summary))\b/i,
  /\bbrought\s+forward\b/i,
  /^(to\s+)?collection\b/i,
  /(^|\s)[cb]\/f\b/i,
]

/** A line whose words say it carries a total. */
export function isSubtotalWords(description: string): boolean {
  return SUBTOTAL_WORDS.some((r) => r.test(description.trim()))
}

/** A heading that starts a collection or summary page: every row under it repeats totals. */
const COLLECTION_HEADING = /\b(collection|summary)\b|carried\s+to\b|brought\s+forward\b/i

/** New materials one import may create (security L1); past it, rows link or stay unlinked. */
export const MAX_IMPORT_NEW_MATERIALS = 200

export type BoqCells = Partial<Record<BoqImportField, string>>

/** What a person chose in the preview; typed values replace the cell text before checking. */
export type BoqRowFixes = {
  phase?: ProjectPhase
  /** Read this row as an item, or as a subtotal, whatever its shape says. */
  kind?: 'item' | 'subtotal'
  /** `create` undoes an earlier "Leave unlinked": a new name is created again. */
  material?: 'create' | 'unlinked' | { id: string }
  /** null: Leave blank. */
  areaId?: string | null
  skip?: boolean
}

export type BoqCheckContext = {
  /** The project's present phases. */
  phases: readonly ProjectPhase[]
  /** Its live areas. */
  areas: readonly { id: string; name: string }[]
  /** The organization's live materials. */
  materials: readonly { id: string; name: string; unit: string }[]
}

export type BoqRowValues = {
  description: string | null
  specification: string | null
  unit: string | null
  quantity: string | null
  rate: string | null
  amount: string | null
  /** The amount the file states, when it states one. */
  fileAmount: string | null
  section: string | null
  itemRef: string | null
  materialName: string | null
  areaName: string | null
}

export type CheckedBoqRow = {
  rowNumber: number
  kind: ImportRowKind
  status: ImportRowStatus
  values: BoqRowValues
  phase: ProjectPhase | null
  material: { id: string } | { newName: string } | null
  areaId: string | null
  problems: ImportProblem[]
}

const clean = (v: string | undefined): string => (v ?? '').replace(/\s+/g, ' ').trim()
const naira = (v: string) => `₦${displayMoney(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`
const quantityWords = (v: string) => new Decimal(v).toString()

const EMPTY: BoqRowValues = {
  description: null,
  specification: null,
  unit: null,
  quantity: null,
  rate: null,
  amount: null,
  fileAmount: null,
  section: null,
  itemRef: null,
  materialName: null,
  areaName: null,
}

type Problems = {
  list: ImportProblem[]
  error: (field: string, code: string, message: string) => void
  note: (field: string, code: string, message: string) => void
}

function problems(): Problems {
  const list: ImportProblem[] = []
  return {
    list,
    error: (field, code, message) => list.push({ field, code, message, severity: 'error' }),
    note: (field, code, message) => list.push({ field, code, message, severity: 'note' }),
  }
}

const unreadable = (field: string, text: string) =>
  `Can't read "${text}" as a ${field}. Type the number.`

const MAX_WHOLE = { quantity: 11, rate: 12, amount: 12 } as const

/** The words for a number that didn't parse. */
function numberProblem(
  field: 'quantity' | 'rate' | 'amount',
  reason: Exclude<ParsedNumber, { ok: true }>['reason'],
  textValue: string,
): string {
  switch (reason) {
    case 'negative': {
      // "(500.00)" is an accountant's minus: say how it was read, so the fix is obvious.
      const read = `"${textValue.trim()}" reads as a negative ${field}.`
      return field === 'quantity'
        ? `${read} Enter a quantity above 0.`
        : `${read} Enter a ${field} of 0 or more.`
    }
    case 'too_large':
      return `This ${field} is too large: use up to ${MAX_WHOLE[field]} digits before the point.`
    case 'ambiguous':
      return `Can't tell where the point is in "${textValue}". Use 1,234.56 or 1234.56.`
    default:
      return unreadable(field, textValue)
  }
}

/** A text field with a length limit; an error when it's too long or has hidden characters. */
function text(p: Problems, field: string, value: string, max: number): string | null {
  if (!value) return null
  if (hasHiddenCharacters(value)) {
    p.error(field, 'hidden_characters', 'Remove the hidden characters from this cell.')
  }
  if (value.length > max) p.error(field, 'too_long', `Use ${max} characters or fewer.`)
  return value
}

type Priced = { quantity: string | null; rate: string | null; unit: string | null }

/** Quantity, rate and unit, or a lump sum when only an amount is given. */
function priceOf(p: Problems, cells: BoqCells, amount: ParsedNumber | null): Priced {
  const unitText = clean(cells.unit)
  const qText = clean(cells.quantity)
  const rText = clean(cells.rate)
  if (!qText && !rText && amount?.ok) {
    const unit = text(p, 'unit', unitText || LUMP_SUM_UNIT, 16)
    p.note(
      'quantity',
      'lump_sum',
      `Read as a lump sum: 1 ${unit ?? LUMP_SUM_UNIT} at ${naira(amount.value)}.`,
    )
    return { quantity: '1.000', rate: amount.value, unit }
  }
  const q = parseQuantityText(qText)
  let quantity: string | null = null
  if (!q) p.error('quantity', 'quantity_missing', 'Enter a quantity.')
  else if (!q.ok)
    p.error('quantity', `quantity_${q.reason}`, numberProblem('quantity', q.reason, qText))
  else if (new Decimal(q.value).isZero()) {
    p.error('quantity', 'quantity_zero', 'Enter a quantity above 0.')
  } else {
    quantity = q.value
    if (q.rounded) p.note('quantity', 'quantity_rounded', 'Quantity kept to 3 decimal places.')
  }
  const r = parseMoneyText(rText)
  let rate: string | null = null
  if (!r) {
    if (quantity && amount?.ok) {
      const derived = new Decimal(amount.value).div(quantity).toDecimalPlaces(2)
      if (derived.trunc().toFixed(0).length > MAX_WHOLE.rate) {
        p.error(
          'rate',
          'rate_too_large',
          'The rate worked out from the amount is too large. Check the quantity and amount.',
        )
      } else {
        rate = derived.toFixed(2)
        p.note('rate', 'rate_from_amount', `Rate worked out from the amount: ${naira(rate)}.`)
      }
    } else p.error('rate', 'rate_missing', 'Enter a rate.')
  } else if (!r.ok) p.error('rate', `rate_${r.reason}`, numberProblem('rate', r.reason, rText))
  else {
    rate = r.value
    if (r.rounded) p.note('rate', 'rate_rounded', 'Rate rounded to the kobo.')
  }
  if (!unitText) p.error('unit', 'unit_missing', 'Enter a unit, e.g. bag or m².')
  return { quantity, rate, unit: text(p, 'unit', unitText, 16) }
}

type MaterialState = Map<string, { unit: string; name: string }>

/** The row's material: a live one by name, a new one to create, or none (with a note). */
function materialOf(
  p: Problems,
  cells: BoqCells,
  fixes: BoqRowFixes,
  unit: string | null,
  ctx: BoqCheckContext,
  created: MaterialState,
): CheckedBoqRow['material'] {
  const name = clean(cells.material)
  if (fixes.material === 'unlinked') return null
  const fitsUnit = (m: { name: string; unit: string }) => {
    if (unit && m.unit.toLowerCase() === unit.toLowerCase()) return true
    p.note(
      'material',
      'unit_mismatch',
      `${m.name} is priced per ${m.unit}; this item is in ${unit ?? 'no unit'}. Left unlinked.`,
    )
    return false
  }
  if (typeof fixes.material === 'object') {
    const chosen = ctx.materials.find((m) => m.id === (fixes.material as { id: string }).id)
    if (!chosen) {
      p.error('material', 'material_missing', 'That material is no longer available. Pick again.')
      return null
    }
    return fitsUnit(chosen) ? { id: chosen.id } : null
  }
  if (!name) return null
  const existing = ctx.materials.find((m) => m.name.toLowerCase() === name.toLowerCase())
  if (existing) return fitsUnit(existing) ? { id: existing.id } : null
  // The same rules as a material added by hand (materialName): 2–80 characters, nothing hidden.
  if (hasHiddenCharacters(name)) {
    p.note(
      'material',
      'material_hidden_characters',
      'The material name has hidden characters, so the item is left unlinked.',
    )
    return null
  }
  if (name.length < 2 || name.length > 80) {
    p.note('material', 'material_name', 'A material name needs 2 to 80 characters. Left unlinked.')
    return null
  }
  const seen = created.get(name.toLowerCase())
  if (seen) return fitsUnit(seen) ? { newName: seen.name } : null
  if (!unit) return null
  if (created.size >= MAX_IMPORT_NEW_MATERIALS) {
    p.error(
      'material',
      'too_many_new_materials',
      `This file would add more than ${MAX_IMPORT_NEW_MATERIALS} new materials. Link an existing material or leave it unlinked.`,
    )
    return null
  }
  created.set(name.toLowerCase(), { unit, name })
  p.note('material', 'new_material', `New material: ${name}`)
  return { newName: name }
}

/** The row's area: chosen, matched by name, or blank; an unknown name must be fixed. */
function areaOf(p: Problems, cells: BoqCells, fixes: BoqRowFixes, ctx: BoqCheckContext) {
  if (fixes.areaId === null) return null
  if (typeof fixes.areaId === 'string') {
    const chosen = ctx.areas.find((a) => a.id === fixes.areaId)
    if (chosen) return chosen
    p.error('area', 'area_missing', 'That area is no longer on this project. Pick again.')
    return null
  }
  const name = clean(cells.area)
  if (!name) return null
  const found = ctx.areas.find((a) => a.name.toLowerCase() === name.toLowerCase())
  if (!found) p.error('area', 'area_unknown', `No area called ${name} on this project.`)
  return found ?? null
}

type Section = {
  /** The bill heading's text, carried down to its items. */
  name: string | null
  /** Its phase; a heading that doesn't read as one keeps the phase above. */
  phase: ProjectPhase | null
  /** The heading has hidden characters: its items can't be ready until it's fixed. */
  bad: boolean
  /** A collection or summary page: its rows repeat totals. */
  collection: boolean
  items: number
  running: Decimal
}

/**
 * Every staged row, in file order: headings start a bill section for the rows under it, subtotals
 * are skipped, and each item is read and checked. The section and its phase carry down.
 */
export function checkBoqRows(
  rows: readonly { rowNumber: number; cells: BoqCells; fixes: BoqRowFixes }[],
  ctx: BoqCheckContext,
): CheckedBoqRow[] {
  const out: CheckedBoqRow[] = []
  const created: MaterialState = new Map()
  let s: Section = {
    name: null,
    phase: null,
    bad: false,
    collection: false,
    items: 0,
    running: new Decimal(0),
  }
  for (const row of [...rows].sort((a, b) => a.rowNumber - b.rowNumber)) {
    const c = row.cells
    const description = clean(c.description)
    const numbers = [c.quantity, c.rate, c.amount].some((v) => clean(v) !== '')
    const base = { rowNumber: row.rowNumber, phase: null, material: null, areaId: null }
    if (!numbers && row.fixes.kind !== 'item') {
      const p = problems()
      // A heading (or a blank line): it starts a section when it has words.
      if (description) {
        const bad = hasHiddenCharacters(description)
        if (bad)
          p.error(
            'description',
            'hidden_characters',
            'Remove the hidden characters from this heading.',
          )
        s = {
          name: description.slice(0, 120),
          phase: phaseFromSection(description) ?? s.phase,
          bad,
          collection: COLLECTION_HEADING.test(description),
          items: 0,
          running: new Decimal(0),
        }
      }
      out.push({
        ...base,
        kind: 'heading',
        status: p.list.length > 0 ? 'needs_fix' : 'skipped',
        values: { ...EMPTY, description: description || null, section: s.name },
        phase: s.phase,
        problems: p.list,
      })
      continue
    }
    const amount = parseMoneyText(c.amount)
    if (row.fixes.kind !== 'item' && subtotalReason(row, s, description, amount)) {
      const p = problems()
      const reason = subtotalReason(row, s, description, amount)
      if (reason === 'running') {
        p.note('kind', 'read_as_subtotal', 'Read as a subtotal of the rows above.')
      }
      out.push({
        ...base,
        kind: 'subtotal',
        status: 'skipped',
        values: {
          ...EMPTY,
          description: description || null,
          fileAmount: amount?.ok ? amount.value : null,
          section: s.name,
        },
        problems: p.list,
      })
      continue
    }
    const item = checkItem(row, ctx, created, s, amount)
    out.push(item)
    s.items += 1
    if (item.values.amount) s.running = s.running.plus(item.values.amount)
  }
  return out
}

/**
 * Why a row is a subtotal, or null: a person said so; it's under a collection heading; its
 * words say so (an amount alone); or, with no item ref, its amount alone equals two or more
 * items above it in the section (within ₦1).
 */
function subtotalReason(
  row: { cells: BoqCells; fixes: BoqRowFixes },
  s: Section,
  description: string,
  amount: ParsedNumber | null,
): 'fix' | 'collection' | 'words' | 'running' | null {
  if (row.fixes.kind === 'subtotal') return 'fix'
  if (s.collection) return 'collection'
  const amountOnly = !clean(row.cells.quantity) && !clean(row.cells.rate) && amount?.ok
  if (!amountOnly) return null
  if (description && isSubtotalWords(description)) return 'words'
  const matches = s.items >= 2 && s.running.minus(amount.value).abs().lte(1)
  return matches && !clean(row.cells.itemRef) ? 'running' : null
}

function checkItem(
  row: { rowNumber: number; cells: BoqCells; fixes: BoqRowFixes },
  ctx: BoqCheckContext,
  created: MaterialState,
  section: Section,
  amountCell: ParsedNumber | null,
): CheckedBoqRow {
  const c = row.cells
  const p = problems()
  if (section.bad) {
    p.error('section', 'section_hidden_characters', 'Fix the bill heading above this row first.')
  }
  const description = text(p, 'description', clean(c.description), 500)
  if (!description || description.length < 2) {
    p.error('description', 'description_missing', 'Add a description.')
  }
  if (amountCell && !amountCell.ok) {
    p.error(
      'amount',
      `amount_${amountCell.reason}`,
      numberProblem('amount', amountCell.reason, clean(c.amount)),
    )
  }
  const priced = priceOf(p, c, amountCell)
  let amount: string | null = null
  if (priced.quantity && priced.rate) {
    if (isAmountTooLarge(priced.quantity, priced.rate)) {
      p.error('amount', 'amount_too_large', 'Quantity × rate is too large. Check both.')
    } else {
      amount = lineAmount(priced.quantity, priced.rate)
      if (amountCell?.ok && new Decimal(amountCell.value).minus(amount).abs().gt(1)) {
        p.note(
          'amount',
          'amount_differs',
          `The file says ${naira(amountCell.value)}; ${quantityWords(priced.quantity)} × ${naira(priced.rate)} = ${naira(amount)}. Vento Real Estate keeps quantity × rate.`,
        )
      }
    }
  }
  const phase = row.fixes.phase ?? phaseFromSection(c.phase) ?? section.phase
  if (!phase) p.error('phase', 'phase_missing', 'Pick a phase.')
  else if (!ctx.phases.includes(phase)) {
    p.error(
      'phase',
      'phase_not_on_project',
      `This project has no ${PHASE_LABELS[phase]} phase. Pick a phase.`,
    )
  }
  const material = materialOf(p, c, row.fixes, priced.unit, ctx, created)
  const area = areaOf(p, c, row.fixes, ctx)
  // Every text check runs before the status is decided, so no ready row can fail a database check.
  const specification = text(p, 'specification', clean(c.specification), 500)
  const itemRef = text(p, 'itemRef', clean(c.itemRef), 20)
  const errors = p.list.some((x) => x.severity === 'error')
  return {
    rowNumber: row.rowNumber,
    kind: 'item',
    status: row.fixes.skip ? 'skipped' : errors ? 'needs_fix' : 'ready',
    values: {
      description,
      specification,
      unit: priced.unit,
      quantity: priced.quantity,
      rate: priced.rate,
      amount,
      fileAmount: amountCell?.ok ? amountCell.value : null,
      section: section.name,
      itemRef,
      materialName: clean(c.material) || null,
      areaName: area?.name ?? null,
    },
    phase,
    material,
    areaId: area?.id ?? null,
    problems: p.list,
  }
}

export type BoqImportCounts = {
  ready: number
  needsFix: number
  skipped: number
  headings: number
  subtotals: number
  /** Σ what the file states (its amount, else quantity × rate) over items not skipped. */
  fileTotal: string
  /** Σ Vento's amounts over ready items. */
  total: string
  perPhase: { phase: ProjectPhase; items: number; total: string }[]
  newMaterials: number
}

/** The preview's counts, from checked rows. */
export function countBoqImport(
  rows: readonly Pick<CheckedBoqRow, 'kind' | 'status' | 'values' | 'phase' | 'material'>[],
): BoqImportCounts {
  let fileTotal = new Decimal(0)
  let total = new Decimal(0)
  const perPhase = new Map<ProjectPhase, { items: number; total: Decimal }>()
  const newNames = new Set<string>()
  const counts = { ready: 0, needsFix: 0, skipped: 0, headings: 0, subtotals: 0 }
  for (const r of rows) {
    if (r.kind === 'heading') {
      counts.headings += 1
      if (r.status === 'needs_fix') counts.needsFix += 1
    } else if (r.kind === 'subtotal') counts.subtotals += 1
    else if (r.status === 'skipped') counts.skipped += 1
    else if (r.status === 'needs_fix') counts.needsFix += 1
    else counts.ready += 1
    if (r.kind !== 'item' || r.status === 'skipped') continue
    fileTotal = fileTotal.plus(r.values.fileAmount ?? r.values.amount ?? 0)
    if (r.status !== 'ready' || !r.values.amount || !r.phase) continue
    total = total.plus(r.values.amount)
    const ph = perPhase.get(r.phase) ?? { items: 0, total: new Decimal(0) }
    perPhase.set(r.phase, { items: ph.items + 1, total: ph.total.plus(r.values.amount) })
    if (r.material && 'newName' in r.material) newNames.add(r.material.newName.toLowerCase())
  }
  return {
    ...counts,
    fileTotal: displayMoney(fileTotal),
    total: displayMoney(total),
    perPhase: PROJECT_PHASES.flatMap((phase) => {
      const ph = perPhase.get(phase)
      return ph ? [{ phase, items: ph.items, total: displayMoney(ph.total) }] : []
    }),
    newMaterials: newNames.size,
  }
}
