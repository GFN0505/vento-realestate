/*
 * Where focus goes after a preview fix (UI review 1). A fix can remove the control that was
 * pressed (Skip row becomes Include row; a fixed row loses its phase picker), which would drop
 * focus on the page body. Rows carry `data-import-row` (and their fixes line
 * `data-import-fixes`), a fix button `data-fix`, and the row's number `data-row-heading`.
 */

const FOCUSABLE = 'input:not([type="hidden"]), select, button'

const parts = (row: number) =>
  Array.from(
    document.querySelectorAll<HTMLElement>(
      `[data-import-row="${row}"], [data-import-fixes="${row}"]`,
    ),
  )

function first(elements: HTMLElement[], selector: string): HTMLElement | null {
  for (const el of elements) {
    const found = el.querySelector<HTMLElement>(selector)
    if (found) return found
  }
  return null
}

/** The next row (in page order) that still needs a fix, else the first one before it. */
function nextNeedingFix(row: number, like?: string): HTMLElement | null {
  const rows = Array.from(
    document.querySelectorAll<HTMLElement>('[data-import-row][data-needs-fix]'),
  ).filter((r) => Number(r.dataset.importRow) !== row)
  const after = rows.find((r) => Number(r.dataset.importRow) > row) ?? rows[0]
  if (!after) return null
  const next = parts(Number(after.dataset.importRow))
  return (like && first(next, like)) || first(next, FOCUSABLE)
}

type Where = {
  row: number
  /** What was focused when the fix started; focus stays put unless it was lost or still there. */
  origin: Element | null
  /** The control that replaces the one pressed, e.g. "Include row" after "Skip row". */
  prefer?: string
  /** A phase, area or section fix: on to the next row that needs one. */
  onward?: boolean
  /** On the next row, the same kind of control if it has one (its phase picker). */
  like?: string
}

const nextFrame = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  )

export async function focusAfterFix({ row, origin, prefer, onward, like }: Where): Promise<void> {
  await nextFrame()
  const active = document.activeElement
  const lost = !active || active === document.body || !active.isConnected
  if (!lost && active !== origin) return
  const target =
    (prefer && first(parts(row), `[data-fix="${prefer}"]`)) ||
    (onward && nextNeedingFix(row, like)) ||
    (onward ? null : first(parts(row), FOCUSABLE)) ||
    first(parts(row), '[data-row-heading]')
  if (target && target !== active) target.focus()
}
