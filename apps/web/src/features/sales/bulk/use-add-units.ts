import { useQueryClient } from '@tanstack/react-query'
import type { UnitRunPreview } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { focusFirst } from '../form-parts'
import { SALES_TOAST } from '../sales-toast'
import { invalidateSales } from '../units/units-queries'
import {
  blankRow,
  blankType,
  checkRun,
  fieldOrder,
  NEW_TYPE,
  type NewType,
  type RunProblems,
  type RunRow,
} from './add-units-values'

/** Server refusals that belong beside a row ("A-05 is in two rows.") go to the run's line. */
const RUN_REASONS = new Set([
  'range_invalid',
  'too_many_units',
  'duplicate_in_run',
  'type_name_taken',
  'too_many_areas',
  'too_many_types',
])

/**
 * Add units' state: the rows and inline types (kept through Back, errors and going offline),
 * Preview (`units.preview`, nothing written) and Create (`units.bulkCreate`, one transaction).
 */
export function useAddUnits(
  project: { id: string; name: string } | undefined,
  formId: string,
  onDone: () => void,
) {
  const projectId = project?.id
  const queryClient = useQueryClient()
  const [rows, setRowsState] = useState<RunRow[]>(() => [blankRow()])
  const [types, setTypesState] = useState<NewType[]>([])
  // What was typed last, read by Preview and Create: a click straight after typing must never
  // check the rows of the render before (CI flake, "A-03 is in two rows." missed).
  const latest = useRef({ rows, types })
  const setRows = (next: (rs: RunRow[]) => RunRow[]) => {
    latest.current.rows = next(latest.current.rows)
    setRowsState(latest.current.rows)
  }
  const setTypes = (next: (ts: NewType[]) => NewType[]) => {
    latest.current.types = next(latest.current.types)
    setTypesState(latest.current.types)
  }
  const [problems, setProblems] = useState<RunProblems>({})
  const [preview, setPreview] = useState<UnitRunPreview | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const dirty = rows.some((r) => r.from.trim() || r.blockName.trim()) || types.length > 0

  const setRow = (key: string, patch: Partial<RunRow>) => {
    if (patch.type === NEW_TYPE) {
      const type = blankType()
      setTypes((t) => [...t, type])
      patch = { ...patch, type: `new:${type.key}` }
    }
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  }
  const setType = (key: string, patch: Partial<NewType>) =>
    setTypes((ts) => ts.map((t) => (t.key === key ? { ...t, ...patch } : t)))
  const addRow = () => setRows((rs) => [...rs, blankRow(rs.at(-1)?.type ?? '')])
  const removeRow = (key: string) => setRows((rs) => rs.filter((r) => r.key !== key))

  function checked() {
    if (!projectId) {
      setProblems({ project: 'Choose a project' })
      focusFirst(formId, ['project'], { project: true })
      return null
    }
    const { rows: now, types: newTypes } = latest.current
    const run = checkRun(projectId, now, newTypes)
    if (!run.ok) {
      setProblems(run.problems)
      // Rows' fields carry their own ids (`${row.key}-from`), not the form's.
      focusFirst('', fieldOrder(now, newTypes), run.problems)
      return null
    }
    setProblems({})
    return run
  }

  async function call<T>(job: () => Promise<T>): Promise<T | null> {
    setError(null)
    if (!connection.isOnline()) {
      setError(new Error(OFFLINE_SAVE_ERROR))
      return null
    }
    setPending(true)
    try {
      return await job()
    } catch (caught) {
      // The run's own refusals read beside the rows; anything else above the buttons.
      if (RUN_REASONS.has(errorReason(caught) ?? '') && caught instanceof Error) {
        setProblems({ run: caught.message })
        setPreview(null)
      } else setError(caught)
      return null
    } finally {
      setPending(false)
    }
  }

  return {
    rows,
    types,
    problems,
    preview,
    error,
    pending,
    dirty,
    setRow,
    setType,
    addRow,
    removeRow,
    back: () => setPreview(null),
    showPreview: async () => {
      const run = checked()
      if (!run) return
      const out = await call(() => client.sales.units.preview(run.input))
      if (out) setPreview(out)
    },
    create: async () => {
      const run = checked()
      if (!run) return
      const out = await call(() => client.sales.units.bulkCreate(run.input))
      if (!out) return
      invalidateSales(queryClient)
      onDone()
      toast.success(createdToast(out.created, out.skipped.length, project?.name ?? ''), SALES_TOAST)
    },
  }
}

/** "60 units added to Victoria Gardens Phase 2" (the sheet fills in the project's name). */
export function createdToast(created: number, skipped: number, project: string): string {
  const what = `${created} ${created === 1 ? 'unit' : 'units'} added${project ? ` to ${project}` : ''}`
  return skipped > 0 ? `${what} · ${skipped} skipped` : what
}
