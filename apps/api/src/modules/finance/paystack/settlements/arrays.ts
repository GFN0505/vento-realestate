import { type SQL, sql } from 'drizzle-orm'

// Postgres array literals bound as ONE parameter each (as ledger/openings/sql.ts `uuidArray`): a
// settlement of 1,000 payments is three parameters, never 3,000. Paystack's references are text
// it chose, so each element is quoted and escaped; nothing reaches the query text.

const quoted = (v: string) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

export function textArray(values: readonly string[]): SQL {
  return sql`${`{${values.map(quoted).join(',')}}`}::text[]`
}

export function uuidList(ids: readonly string[]): SQL {
  return sql`${`{${ids.join(',')}}`}::uuid[]`
}

/** Money strings or null (a fee Paystack didn't list), as numeric[]. */
export function numericArray(values: readonly (string | null)[]): SQL {
  return sql`${`{${values.map((v) => (v === null ? 'NULL' : v)).join(',')}}`}::numeric[]`
}
