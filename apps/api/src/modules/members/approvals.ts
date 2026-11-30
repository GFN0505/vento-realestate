import { entityLimit, projectAccessText, projectLimit } from '@vento/shared'
import { and, asc, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import { limitDetailsOf } from '@/access/effective-limits'
import type { ApprovalPlugin, ExecuteResult } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { entities, projects } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { accessSnapshot } from './access-snapshot'
import { applyMemberAccess, describeTarget } from './members.service'

// "Make someone an owner" (access.member.make_owner): changing a member's role to Owner. Applied
// by applyMemberAccess, the only writer of a member's role, with the new-owner alerts.

export const memberAccessPayload = z.object({
  memberId: z.uuid(),
  roleId: z.uuid(),
  entityIds: entityLimit,
  /** Omitted (and requests saved before project limits) keeps the current project limit. */
  projectIds: projectLimit.optional(),
  /** The target's access rows when asked; execute goes stale if they changed. */
  current: accessSnapshot.optional(),
})

type Payload = z.output<typeof memberAccessPayload>

/** Names of this organization's rows, sorted. */
async function namesOf(
  tx: DbOrTx,
  organizationId: string,
  table: typeof projects | typeof entities,
  ids: readonly string[],
): Promise<string[]> {
  if (!ids.length) return []
  const rows = await tx
    .select({ name: table.name })
    .from(table)
    .where(and(eq(table.organizationId, organizationId), inArray(table.id, [...ids])))
    .orderBy(asc(table.name))
  return rows.map((r) => r.name)
}

const companiesText = (names: readonly string[]) => names.join(', ') || 'No companies'

/**
 * The approver's Access line, before and after, always shown: "Only Victoria Gardens Phase 2"
 * kept as it is, or the companies or projects it changes to.
 */
async function accessChange(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  p: Payload,
): Promise<{ field: string; before: string; after: string }> {
  const now = await limitDetailsOf(tx, ctx.organizationId, 'member', p.memberId)
  const before = now.projects.length
    ? projectAccessText(now.projects.map((x) => x.name))
    : now.entities.length
      ? companiesText(now.entities.map((e) => e.name))
      : 'All companies'
  let after: string
  if (p.projectIds === undefined && now.projects.length) after = before
  else if (p.projectIds) {
    after = projectAccessText(await namesOf(tx, ctx.organizationId, projects, p.projectIds))
  } else if (p.entityIds === null) after = 'All companies'
  else after = companiesText(await namesOf(tx, ctx.organizationId, entities, p.entityIds))
  return { field: 'Access', before, after }
}

export const makeOwnerPlugin: ApprovalPlugin<Payload, ExecuteResult> = {
  key: 'access.member.make_owner',
  permission: { module: 'settings', action: 'edit' },
  payload: memberAccessPayload,
  subject: (p) => ({ type: 'member', id: p.memberId }),
  async describe(tx, ctx, p) {
    const target = await describeTarget(tx, ctx.organizationId, p.memberId)
    if (!target) throw notFound()
    return {
      entityId: null,
      summary: {
        title: `Make ${target.name} an owner`,
        recordLabel: target.name,
        recordLink: '/settings/team',
        amount: null,
        changes: [
          { field: 'Role', before: target.roleName, after: 'Owner' },
          await accessChange(tx, ctx, p),
        ],
      },
    }
  },
  async excluded(tx, ctx, p) {
    const target = await describeTarget(tx, ctx.organizationId, p.memberId)
    return target
      ? [
          {
            userId: target.userId,
            reason: "You're the person being made an owner, so another owner approves it.",
          },
        ]
      : []
  },
  execute: (tx, ctx, p, meta) => applyMemberAccess(tx, ctx, p, meta),
}
