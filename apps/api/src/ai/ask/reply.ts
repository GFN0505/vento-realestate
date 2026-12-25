import {
  ASK_COPY,
  ASK_LINKS,
  type AskLink,
  type AskReply,
  type AskStoredLink,
  type AskStoredReply,
  type AskTurn,
  askHref,
  askLimitReachedCopy,
  hasPermission,
} from '@vento/shared'
import { and, inArray } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { projects } from '@/db/schema'
import { projectScope } from '@/modules/projects/project-access'
import type { StoredTurn } from './store'

// Replies the panel renders: the server's fixed ones (limit, full, unavailable) and stored
// answers rebuilt for showing again. Links are rebuilt every time from ASK_LINKS and dropped when
// the person can no longer open them (feature, permission, or an id outside their limits).

type LinkContext = Pick<ServiceContext, 'features' | 'member'>

/** A fixed reply: no model, no links. */
export function fixedReply(
  kind: 'limit_reached' | 'conversation_full' | 'unavailable',
  limit = 0,
): AskReply {
  const answer =
    kind === 'limit_reached'
      ? askLimitReachedCopy(limit)
      : kind === 'conversation_full'
        ? ASK_COPY.conversationFull
        : ASK_COPY.unavailable
  return { kind, answer, basis: null, suggestions: [], links: [] }
}

/** Within the member's company and project limits (null = not limited). */
function withinLimits(ctx: LinkContext, link: AskStoredLink): boolean {
  const { entityIds, projectIds } = ctx.member
  const entity = link.search.entity
  if (entity && entityIds !== null && !entityIds.includes(entity)) return false
  for (const project of [link.search.project, link.params.projectId]) {
    if (project && projectIds !== null && !projectIds.includes(project)) return false
  }
  return true
}

/**
 * The link as a URL, or null when the person can't open it. A project id inside a company limit
 * (not a project limit) is checked by the tools that produce it; this re-checks what it can
 * without reading the database.
 */
export function linkFor(ctx: LinkContext, link: AskStoredLink): AskLink | null {
  const target = ASK_LINKS[link.key]
  if (target.feature && !ctx.features.has(target.feature)) return null
  if (target.permission && !hasPermission(ctx.member.permissions, target.permission, 'view')) {
    return null
  }
  if (!withinLimits(ctx, link)) return null
  const href = askHref(link.key, link.params, link.search)
  return href ? { key: link.key, label: link.label || target.label, href } : null
}

/**
 * The DB half of the check (lane B): a project id in a link is inside the member's companies, not
 * only their project limit, so a member limited to one company never gets a link to another
 * company's project. Run when an answer is built; stored links then carry the project's company
 * in `search.entity`, which `withinLimits` re-checks on every replay.
 */
export async function projectLinkInScope(
  ctx: Pick<ServiceContext, 'db' | 'organizationId' | 'member'>,
  link: AskStoredLink,
): Promise<boolean> {
  const ids = [link.search.project, link.params.projectId].filter((v): v is string => Boolean(v))
  if (ids.length === 0) return true
  const rows = await ctx.db
    .select({ id: projects.id })
    .from(projects)
    .where(and(projectScope(ctx), inArray(projects.id, ids)))
  return rows.length === new Set(ids).size
}

/** A stored answer as the panel shows it, links rebuilt and re-checked. */
export function replyFromStored(ctx: LinkContext, stored: AskStoredReply): AskReply {
  const links = stored.links.flatMap((l) => {
    const built = linkFor(ctx, l)
    return built ? [built] : []
  })
  return { ...stored, links }
}

/** A stored question as a turn: failed shows the try-again copy; in progress or erased, none. */
export function turnOf(ctx: LinkContext, turn: StoredTurn): AskTurn {
  const reply =
    turn.outcome === 'failed' && !turn.erased
      ? fixedReply('unavailable')
      : turn.answer
        ? replyFromStored(ctx, turn.answer)
        : null
  return {
    id: turn.id,
    position: turn.position,
    askedAt: turn.askedAt.toISOString(),
    question: turn.question,
    reply,
  }
}
