// Postgres binds at most 65,535 parameters in one statement, and a multi-row insert binds one per
// value. A 2,000-sale register import wrote ~25,000 receipt allocations in one statement and was
// refused, so every bulk insert on that path writes in chunks sized by the row's width. The
// default budget leaves headroom under the limit; a test passes a small one to cross a chunk
// boundary with a few rows.

export const MAX_BIND_PARAMETERS = 65_535
export const DEFAULT_PARAMETER_BUDGET = 30_000

/** `parameters`: the most one statement may bind (default 30,000). */
export type ChunkOptions = { parameters?: number }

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
export function rowsPerStatement(width: number, options: ChunkOptions = {}): number {
  const budget = Math.min(options.parameters ?? DEFAULT_PARAMETER_BUDGET, MAX_BIND_PARAMETERS)
  return Math.max(1, Math.floor(budget / Math.max(1, width)))
}

/** Runs `write` over `rows` in chunks under the bind limit, in order; returns what each returned. */
export async function inChunks<T extends object, R>(
  rows: readonly T[],
  write: (chunk: T[]) => Promise<R[]>,
  options: ChunkOptions = {},
): Promise<R[]> {
  const out: R[] = []
  await eachChunk(
    rows,
    async (chunk) => {
      out.push(...(await write(chunk)))
    },
    options,
  )
  return out
}

/** As inChunks, for writes that return nothing. */
export async function eachChunk<T extends object>(
  rows: readonly T[],
  write: (chunk: T[]) => Promise<unknown>,
  options: ChunkOptions = {},
): Promise<void> {
  if (rows.length === 0) return
  const size = rowsPerStatement(widthOf(rows), options)
  for (let i = 0; i < rows.length; i += size) await write(rows.slice(i, i + size))
}
