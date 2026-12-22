import type { BoqImportRow } from '@vento/shared'
import type { RowSet } from './use-fixes'

const has = (row: BoqImportRow, ...codes: string[]) =>
  row.problems.some((p) => codes.includes(p.code))

export const needsPhase = (row: BoqImportRow) => has(row, 'phase_missing', 'phase_not_on_project')

/** An area the project doesn't have: pick one of its areas, or Leave blank. */
export const needsArea = (row: BoqImportRow) =>
  row.kind === 'item' && has(row, 'area_unknown', 'area_missing')

/** The file names a material the row isn't linked to: someone chose Leave unlinked (T4). */
export const leftUnlinked = (row: BoqImportRow) =>
  row.kind === 'item' &&
  !row.material &&
  Boolean(row.values.materialName) &&
  !has(row, 'material_name')

/** The material the row links to in the rates library, said quietly (UI review 14). */
export const linkedTo = (row: BoqImportRow) =>
  row.kind === 'item' && row.material && 'id' in row.material ? row.material.name : null

export type RowAction = { label: string; set: RowSet; next?: string; onward?: boolean }

/**
 * A row's quick fixes (plan §9): Create material or Leave unlinked; Leave blank for an unknown
 * area; Skip or Include; Mark as item for a row read as a heading or subtotal, Mark as subtotal
 * for one read as an item. `next` is the control that takes its place, for focus (UI review 1).
 * A row fixed on this page (`kept`) keeps Skip row once ready, so its line doesn't vanish.
 */
export function rowActions(row: BoqImportRow, kept = false): RowAction[] {
  const isItem = row.kind === 'item'
  const actions: RowAction[] = []
  if (isItem && row.material && 'newName' in row.material)
    actions.push({
      label: 'Leave unlinked',
      set: { material: 'unlinked' },
      next: 'Create material',
    })
  if (leftUnlinked(row))
    actions.push({ label: 'Create material', set: { material: 'create' }, next: 'Leave unlinked' })
  if (isItem && has(row, 'material_missing', 'too_many_new_materials'))
    actions.push({
      label: 'Leave unlinked',
      set: { material: 'unlinked' },
      next: 'Create material',
    })
  if (needsArea(row)) actions.push({ label: 'Leave blank', set: { areaId: null }, onward: true })
  if (!isItem) actions.push({ label: 'Mark as item', set: { kind: 'item' }, onward: true })
  if (isItem && row.status === 'needs_fix') {
    actions.push({ label: 'Mark as subtotal', set: { kind: 'subtotal' }, next: 'Mark as item' })
  }
  if (isItem && (row.status === 'needs_fix' || (row.status === 'ready' && kept)))
    actions.push({ label: 'Skip row', set: { skip: true }, next: 'Include row' })
  if (isItem && row.status === 'skipped')
    actions.push({ label: 'Include row', set: { skip: false }, next: 'Skip row' })
  return actions
}

/** Whether a row has anything to say or offer under it in the preview. */
export const hasFixes = (row: BoqImportRow, kept = false) =>
  row.problems.length > 0 ||
  needsPhase(row) ||
  leftUnlinked(row) ||
  linkedTo(row) !== null ||
  rowActions(row, kept).length > 0
