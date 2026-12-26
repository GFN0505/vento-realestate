import { type SQL, sql } from 'drizzle-orm'
import type { MemberContext } from '@/access/context'

// The member's companies as a raw SQL condition, for the plug-in's reads (entityScope's meaning).

/** `column` (a draft's `d.entity_id` by default) within the member's companies, for raw SQL. */
export function inScope(
  member: Pick<MemberContext, 'entityIds'>,
  column: SQL = sql`d.entity_id`,
): SQL {
  if (member.entityIds === null) return sql`true`
  if (member.entityIds.length === 0) return sql`false`
  return sql`${column} in (${sql.join(
    member.entityIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )})`
}
