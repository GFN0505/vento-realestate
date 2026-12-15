// Postgres binds at most 65,535 parameters in one statement, and a multi-row insert binds one per
// value. A 2,000-sale register import wrote ~25,000 receipt allocations in one statement and was
// refused, so every bulk insert on that path writes in chunks sized by the row's width. The budget
// leaves headroom under the limit; tests lower it to cross a chunk boundary with a few rows.

export const MAX_BIND_PARAMETERS = 65_535
const DEFAULT_BUDGET = 30_000

let budget = DEFAULT_BUDGET

/** The parameters one row binds: its defined values (undefined ones are written as `default`). */
function widthOf(rows: readonly object[]): number {
  let width = 1
  for (const row of rows) {
    let n = 0
    for (const value of Object.values(row)) if (value !== undefined) n += 1
    if (n > width) width = n
  }
  return width
}

/** How many rows of this width fit in one statement. */
export function rowsPerStatement(width: number): number {
  return Math.max(1, Math.floor(budget / Math.max(1, width)))
}

/** Runs `write` over `rows` in chunks under the bind limit, in order; returns what each returned. */
export async function inChunks<T extends object, R>(
  rows: readonly T[],
  write: (chunk: T[]) => Promise<R[]>,
): Promise<R[]> {
  const out: R[] = []
  await eachChunk(rows, async (chunk) => {
    out.push(...(await write(chunk)))
  })
  return out
}

/** As inChunks, for writes that return nothing. */
export async function eachChunk<T extends object>(
  rows: readonly T[],
  write: (chunk: T[]) => Promise<unknown>,
): Promise<void> {
  if (rows.length === 0) return
  const size = rowsPerStatement(widthOf(rows))
  for (let i = 0; i < rows.length; i += size) await write(rows.slice(i, i + size))
}

/** For tests: runs `fn` with a smaller parameter budget, so a few rows span several chunks. */
export async function withParameterBudget<T>(parameters: number, fn: () => Promise<T>): Promise<T> {
  const was = budget
  budget = parameters
  try {
    return await fn()
  } finally {
    budget = was
  }
}
