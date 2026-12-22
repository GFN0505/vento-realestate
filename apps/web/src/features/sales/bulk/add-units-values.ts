import {
  expandUnitRange,
  MAX_UNITS_PER_RUN,
  type UnitKind,
  type UnitRunInput,
  unitNumberKey,
  unitRunInput,
} from '@vento/shared'
import { problemsOf } from '../form-parts'

/*
 * Add units' rows as typed, and the checks that run before Preview: the same range rules as the
 * server (shared `expandUnitRange`), so most mistakes show beside the row without a round trip.
 */

/** A row's Type select: a type's id, or `new:<key>` for a type added in this sheet. */
export const NEW_TYPE = '__new'

export type RunRow = {
  key: string
  blockName: string
  from: string
  to: string
  type: string
  sizeSqm: string
}

export type NewType = {
  key: string
  name: string
  kind: UnitKind | ''
  bedrooms: string
  sizeSqm: string
}

export const RANGE_INVALID =
  'From and To need the same start and a number at the end, like A-01 and A-20.'
export const TOO_MANY = `Add up to ${MAX_UNITS_PER_RUN} units at a time.`

let next = 0
export const newKey = (prefix: string) => `${prefix}${++next}`

export const blankRow = (type = '', blockName = ''): RunRow => ({
  key: newKey('r'),
  blockName,
  from: '',
  to: '',
  type,
  sizeSqm: '',
})

export const blankType = (): NewType => ({
  key: newKey('t'),
  name: '',
  kind: 'house',
  bedrooms: '',
  sizeSqm: '',
})

/** The units a row stands for, or none while it can't be read. */
export function rowNumbers(row: RunRow): string[] {
  if (!row.from.trim()) return []
  const range = expandUnitRange(row.from, row.to)
  return range.ok ? range.numbers : []
}

export const isNewType = (type: string) => type.startsWith('new:')

/** The shared input from the rows and the types they use. */
export function runInput(
  projectId: string,
  rows: readonly RunRow[],
  types: readonly NewType[],
): UnitRunInput {
  const used = new Set(rows.filter((r) => isNewType(r.type)).map((r) => r.type.slice(4)))
  return {
    projectId,
    rows: rows.map((r) => ({
      blockName: r.blockName.trim() || null,
      from: r.from.trim(),
      to: r.to.trim() || null,
      ...(isNewType(r.type) ? { newTypeKey: r.type.slice(4) } : { typeId: r.type || null }),
      sizeSqm: r.sizeSqm.trim() || null,
    })),
    newTypes: types
      .filter((t) => used.has(t.key))
      .map((t) => ({
        key: t.key,
        name: t.name,
        kind: t.kind as UnitKind,
        bedrooms: t.bedrooms.trim() === '' ? null : Number(t.bedrooms),
        sizeSqm: t.sizeSqm,
      })),
  }
}

export type RunProblems = Record<string, string>

/** Problems keyed `${row.key}-from`, `${type.key}-name`…, the ids of the fields they belong to. */
export function checkRun(
  projectId: string,
  rows: readonly RunRow[],
  types: readonly NewType[],
): { ok: true; input: UnitRunInput; count: number } | { ok: false; problems: RunProblems } {
  const problems: RunProblems = {}
  const seen = new Map<string, string>()
  let count = 0
  for (const row of rows) {
    if (!row.type) problems[`${row.key}-type`] = 'Choose a type'
    if (!row.from.trim()) {
      problems[`${row.key}-from`] = 'Enter the first unit number, like A-01'
      continue
    }
    const range = expandUnitRange(row.from, row.to)
    if (!range.ok) {
      problems[`${row.key}-${row.to.trim() ? 'to' : 'from'}`] =
        range.reason === 'too_many_units' ? TOO_MANY : RANGE_INVALID
      continue
    }
    count += range.numbers.length
    for (const n of range.numbers) {
      const k = unitNumberKey(n)
      const other = seen.get(k)
      if (other && other !== row.key) {
        problems[`${row.key}-from`] = `${n} is in two rows.`
        break
      }
      seen.set(k, row.key)
    }
  }
  if (count > MAX_UNITS_PER_RUN) problems.run = TOO_MANY
  const input = runInput(projectId, rows, types)
  const parsed = unitRunInput.safeParse(input)
  if (!parsed.success) {
    for (const [path, message] of Object.entries(problemsOf(parsed.error))) {
      const [list, index, field] = path.split('.')
      const owner =
        list === 'rows'
          ? rows[Number(index)]
          : list === 'newTypes'
            ? input.newTypes?.[Number(index)]
            : undefined
      const name = field === 'typeId' || field === 'newTypeKey' ? 'type' : field
      const key = owner && name ? `${owner.key}-${name}` : 'run'
      problems[key] ??= message
    }
  }
  return Object.keys(problems).length > 0 ? { ok: false, problems } : { ok: true, input, count }
}

/** The order fields sit in on the sheet, for focusing the first problem. */
export function fieldOrder(rows: readonly RunRow[], types: readonly NewType[]): string[] {
  const typeFields = (key: string) =>
    ['name', 'kind', 'bedrooms', 'sizeSqm'].map((f) => `${key}-${f}`)
  return rows.flatMap((r) => {
    const inline = isNewType(r.type) ? types.find((t) => `new:${t.key}` === r.type) : undefined
    return [
      `${r.key}-blockName`,
      `${r.key}-from`,
      `${r.key}-to`,
      `${r.key}-type`,
      ...(inline ? typeFields(inline.key) : []),
      `${r.key}-sizeSqm`,
    ]
  })
}
