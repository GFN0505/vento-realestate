import { type SQL, sql } from 'drizzle-orm'
import type { MemberContext } from '@/access/context'

/**
 * The member's companies over notices (`u`), or null when they reach none: a member limited to
 * projects sees no company money (as Unmatched money in), nor one with no company.
 */
export function noticeScopeSql(
  member: Pick<MemberContext, 'entityIds' | 'projectIds'>,
): SQL | null {
  if (member.projectIds !== null) return null
  const ids = member.entityIds
  if (ids === null) return sql``
  if (ids.length === 0) return null
  return sql`and u.entity_id in (${sql.join(
    ids.map((i) => sql`${i}::uuid`),
    sql`, `,
  )})`
}
