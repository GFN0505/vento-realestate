import { type SQL, sql } from 'drizzle-orm'

/**
 * The ids as one bound uuid[] parameter (an array literal, `'{a,b}'`), so a round counting 5,000
 * deliveries is one parameter, not 5,000, and never near Postgres' bind limit. The ids are uuids
 * from the database; a malformed one fails the cast rather than reaching the query text.
 */
export function uuidArray(ids: readonly string[]): SQL {
  return sql`${`{${ids.join(',')}}`}::uuid[]`
}

/** The Lagos calendar day of a timestamptz column (UTC+1, no daylight saving). */
export const lagosDay = (column: string): SQL =>
  sql.raw(`(${column} at time zone 'Africa/Lagos')::date`)
