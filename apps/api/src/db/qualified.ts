import { getTableName, type SQL, sql } from 'drizzle-orm'
import { toSnakeCase } from 'drizzle-orm/casing'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'

// Drizzle's own marker on alias proxies (internal, so not in its types; a registered symbol).
const IS_ALIAS = Symbol.for('drizzle:IsAlias')

/**
 * `"table"."column"`, always. Drizzle leaves a single-table select's columns unqualified, so in
 * a correlated subquery `m.project_id = "id"` would compare the subquery's own row. Use this for
 * the outer column of every correlated subquery that might run in a single-table select.
 *
 * Plain tables in the default schema only: an aliased table (`alias(...)`) throws, because the
 * name it would print is the alias's and nothing here checks that alias is in the query.
 */
export function qualified(column: AnyPgColumn): SQL {
  if (Reflect.get(column.table, IS_ALIAS) === true) {
    throw new Error(`qualified() takes a plain table's column, not an alias's (${column.name})`)
  }
  // Columns are declared by their TS key; the database names them in snake_case (casing), with
  // Drizzle's own conversion so the two can't disagree.
  const name = column.keyAsName ? toSnakeCase(column.name) : column.name
  return sql.raw(`"${getTableName(column.table)}"."${name}"`)
}
