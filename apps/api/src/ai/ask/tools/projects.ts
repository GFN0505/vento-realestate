import {
  hasPermission,
  listPosInput,
  listProjectsInput,
  listRequestsInput,
  type PermissionSet,
  PHASE_LABELS,
  PROJECT_STATUS_LABELS,
  projectsHomeInput,
} from '@vento/shared'
import { getBudget } from '@/modules/projects/budget.service'
import { listPos } from '@/modules/projects/po-read'
import { listProjects } from '@/modules/projects/projects.service'
import { projectsHome } from '@/modules/projects/projects-home.service'
import { listRequests } from '@/modules/projects/requests.service'
import { basisLine, day, money, percent } from './format'
import { type ToolContext, withParts } from './parts'
import { narrow, searchOf, whereOf } from './scope'

// project_figures (plan §7): the Projects list, the Budget tab, the Purchase orders list and the
// Projects home, each read the way its page reads it. Names of projects only: managers, vendors,
// diary authors and issue descriptions are dropped.

const canView = (p: PermissionSet) => hasPermission(p, 'projects', 'view')
const LISTED = 30

type Narrowed = Awaited<ReturnType<typeof narrow>>

/** A project's page (`tab` '' is Plan & milestones), or the Projects list without one. */
function projectLink(ctx: ToolContext, n: Narrowed, tab: '' | 'budget' | 'issues', label: string) {
  if (!n.project) return ctx.links.mint('projects', { label: 'Projects' })
  return ctx.links.mint('project', {
    label: `${n.project.name} · ${label}`,
    params: { projectId: n.project.id },
    // Not part of the URL; lets the stored link be re-checked against company limits.
    search: { ...(tab && { tab }), ...(n.project.entityId && { entity: n.project.entityId }) },
  })
}

async function progress(ctx: ToolContext, n: Narrowed) {
  const list = await listProjects(
    ctx,
    listProjectsInput.parse({
      entityId: n.company?.id,
      q: n.project?.name,
      sort: 'progress',
      dir: 'asc',
      pageSize: LISTED,
    }),
    ctx.today,
  )
  const rows = list.items.filter((r) => !n.project || r.id === n.project.id)
  return {
    open_projects: list.counts.active,
    behind_schedule: list.counts.behind,
    in_construction: list.counts.inConstruction,
    planning: list.counts.planning,
    projects: rows.map((r) => ({
      project: r.name,
      status: PROJECT_STATUS_LABELS[r.status],
      progress: percent(r.progressPercent),
      planned_by_today: percent(r.plannedPercent),
      behind: r.schedule.behind,
      days_behind: r.schedule.daysBehind,
      planned_handover: day(r.plannedHandoverOn),
    })),
    more: Math.max(0, list.total - rows.length),
    basis: basisLine(n.project ? rows.length : list.total, 'project', 'projects', whereOf(n)),
    link: projectLink(ctx, n, '', 'Plan & milestones'),
  }
}

async function budget(ctx: ToolContext, n: Narrowed) {
  if (n.project) {
    const view = await getBudget(ctx, { projectId: n.project.id })
    const over = (remaining: string) => (remaining.startsWith('-') ? remaining.slice(1) : null)
    return {
      project: n.project.name,
      totals: {
        budget: money(view.totals.budget),
        committed: money(view.totals.committed),
        actual: money(view.totals.actual),
        spent: money(view.totals.spent),
        over_by: over(view.totals.remaining) && money(over(view.totals.remaining) ?? '0'),
      },
      phases: view.phases.map((p) => ({
        phase: PHASE_LABELS[p.phase],
        budget: money(p.budget),
        committed: money(p.committed),
        actual: money(p.actual),
        over_by: over(p.remaining) && money(over(p.remaining) ?? '0'),
      })),
      costs_from_purchasing: view.costsFrom === 'purchasing',
      basis: basisLine(view.phases.length, 'phase', 'phases', n.project.name),
      link: projectLink(ctx, n, 'budget', 'Budget'),
    }
  }
  const home = await projectsHome(
    ctx,
    projectsHomeInput.parse({ view: 'executive', entityId: n.company?.id }),
    ctx.today,
  )
  const b = home.executive?.budget
  if (!b) return { projects: [], basis: null }
  return {
    projects: b.items.map((i) => ({
      project: i.name,
      budget: money(i.budget),
      spent: money(i.spent),
      over_by: i.overBy && money(i.overBy),
    })),
    projects_with_a_boq: b.total,
    listed: 'the largest overrun first, then the largest budget; at most 6',
    costs_from_purchasing: b.costsFrom === 'purchasing',
    basis: basisLine(b.total, 'project', 'projects', whereOf(n)),
    link: projectLink(ctx, n, 'budget', 'Budget'),
  }
}

async function purchasing(ctx: ToolContext, n: Narrowed) {
  const scope = { entityId: n.company?.id, projectId: n.project?.id, page: 1, pageSize: 1 }
  // pageSize 1: only each list's total is read out, never a PO's vendor or lines.
  const count = async (status: 'waiting' | 'open' | 'late') =>
    (await listPos(ctx, listPosInput.parse({ ...scope, status }), ctx.today)).total
  const waiting = await count('waiting')
  const open = await count('open')
  const late = await count('late')
  const requests = await listRequests(ctx, listRequestsInput.parse({ ...scope, status: 'open' }))
  return {
    purchase_orders_waiting_for_approval: waiting,
    purchase_orders_open: open,
    purchase_orders_late: late,
    material_requests_waiting_for_a_po: requests.total,
    basis: basisLine(waiting + open, 'purchase order', 'purchase orders', whereOf(n)),
    link: ctx.links.mint('purchase_orders', {
      label: n.project ? `Purchase orders · ${n.project.name}` : 'Purchase orders',
      search: searchOf(n),
    }),
  }
}

async function siteIssues(ctx: ToolContext, n: Narrowed) {
  const home = await projectsHome(
    ctx,
    projectsHomeInput.parse({ view: 'pm', entityId: n.company?.id, projectId: n.project?.id }),
    ctx.today,
  )
  const issues = home.pm?.issues
  if (!issues) return { open: 0, by_type: null, basis: null }
  return {
    open: issues.open,
    by_type: issues.byType,
    basis: basisLine(issues.open, 'open issue', 'open issues', whereOf(n)),
    link: projectLink(ctx, n, 'issues', 'Issues'),
  }
}

/** The narrowing first; a name the person can't open stops the part with "not found". */
function narrowed(run: (ctx: ToolContext, n: Narrowed) => Promise<Record<string, unknown>>) {
  return async (ctx: ToolContext, input: { company: string; project: string }) => {
    const n = await narrow(ctx, input)
    return n.problem ?? run(ctx, n)
  }
}

export const projectFigures = withParts({
  name: 'project_figures',
  description:
    'Projects and construction figures, as the Projects list, a project page and the Purchase orders list show them.',
  fields: {
    project: 'A project name to narrow to, or "" for all the person can open.',
    company:
      'One of the organization’s companies to narrow to, or "" for all (never the organization’s own name).',
  },
  parts: {
    progress: {
      says: 'each project: status, progress against plan, days behind, planned handover; counts behind schedule',
      feature: 'projects',
      can: canView,
      run: narrowed(progress),
    },
    budget: {
      says: 'budget vs committed and actual, per phase for one project or per project (overruns first)',
      feature: 'projects.costs',
      can: canView,
      run: narrowed(budget),
    },
    purchasing: {
      says: 'purchase orders waiting for approval, open and late; material requests waiting for a PO',
      feature: 'projects.procurement',
      can: canView,
      run: narrowed(purchasing),
    },
    site_issues: {
      says: 'open site issues by type (safety, quality, other)',
      feature: 'projects.site_diary',
      can: canView,
      run: narrowed(siteIssues),
    },
  },
})
