import { type SQL, sql } from 'drizzle-orm'
import type { MemberContext } from '@/access/context'

// Bills are kept per company (plan §6, Q13): a member sees the bills of the companies in their
// limit, and a member limited to projects sees none. Raw-SQL twin of entityScope.

/** `column` is one of the member's companies (true when they have them all). */
export function inCompanies(
  member: Pick<MemberContext, 'entityIds' | 'projectIds'>,
  column: SQL,
): SQL {
  if (member.projectIds !== null) return sql`false`
  if (member.entityIds === null) return sql`true`
  if (member.entityIds.length === 0) return sql`false`
  const ids = sql.join(
    member.entityIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  return sql`${column} in (${ids})`
}
