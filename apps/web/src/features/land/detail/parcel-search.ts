import type { TitleStageType } from '@vento/shared'
import { oneOf, pageParam, uuidParam } from '@vento/ui/lib/search-params'

/*
 * A parcel's address: `/land/<id>?tab=activity&sheet=stage&stage=c_of_o`. Hand-written, not zod
 * (route search validation runs in the entry bundle). Sheets live here so Back closes them.
 */

/** The stage catalog, written out so the entry doesn't load shared's catalog (a test keeps it equal). */
export const STAGE_PARAM_VALUES = [
  'survey_plan',
  'excision_gazette',
  'r_of_o',
  'c_of_o',
  'deed_of_assignment',
  'governors_consent',
] as const satisfies readonly TitleStageType[]

export const PARCEL_TABS = ['documents', 'encumbrances', 'boundary', 'activity'] as const
/**
 * `encumbrance` is Add encumbrance; `encumbrance-edit` and `clear` name theirs in `enc`;
 * `boundary` is Edit (or Add) boundary.
 */
export const PARCEL_SHEETS = [
  'edit',
  'stage',
  'stages',
  'upload',
  'encumbrance',
  'encumbrance-edit',
  'clear',
  'boundary',
] as const
const ENCUMBRANCE_SHEETS: readonly ParcelSheet[] = ['encumbrance-edit', 'clear']

export type ParcelTab = (typeof PARCEL_TABS)[number]
export type ParcelSheet = (typeof PARCEL_SHEETS)[number]

export type ParcelSearch = {
  /** Documents is the default tab. */
  tab?: ParcelTab
  sheet?: ParcelSheet
  /** With `sheet=stage`: which stage the Update title stage sheet opens on. */
  stage?: TitleStageType
  /** With `sheet=upload`: the vault document a new version goes to ("Upload new version"). */
  doc?: string
  /** With `sheet=encumbrance-edit` or `sheet=clear`: the encumbrance's id. */
  enc?: string
  /** The open preview: a document version's id (Back closes it). */
  preview?: string
  /** The activity's page (newest first); page 1 is the bare address. */
  page?: number
  /** An Ask answer's link: land on Activity once it loads, then dropped (Ask brick 2). */
  activity?: 1
  /** The top bar's company (the shell's `?entity`). */
  entity?: string
}

export function validateParcelSearch(search: Record<string, unknown>): ParcelSearch {
  const sheet = oneOf(search.sheet, PARCEL_SHEETS)
  return {
    tab: oneOf(search.tab, PARCEL_TABS),
    sheet,
    // A stage only means something to the stage sheet.
    stage: sheet === 'stage' ? oneOf(search.stage, STAGE_PARAM_VALUES) : undefined,
    doc: sheet === 'upload' ? uuidParam(search.doc) : undefined,
    enc: sheet && ENCUMBRANCE_SHEETS.includes(sheet) ? uuidParam(search.enc) : undefined,
    // A preview sits over the page, never over a sheet.
    preview: sheet ? undefined : uuidParam(search.preview),
    page: pageParam(search.page),
    activity: search.activity === 1 || search.activity === '1' ? 1 : undefined,
  }
}
