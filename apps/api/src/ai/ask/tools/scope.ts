import { listEntities } from '@/modules/entities/entities.service'
import { projectOptions } from '@/modules/projects/projects.service'
import type { ToolContext } from './parts'

// A tool's `project` and `company` inputs only narrow (spec "How it works" 4): a name is looked
// up with the pages' own pickers (the project filter and the company switcher), which read only
// what the person can open. Anything else is "not found", never another organization's row.

export type Found = { id: string; name: string; entityId: string | null }
export type Lookup = { found: Found | null; problem: Record<string, unknown> | null }

const NONE: Lookup = { found: null, problem: null }

/** The exact name (any case) wins; else the only partial match; else ambiguous or not found. */
function pick(
  term: string,
  rows: readonly { id: string; name: string; entityId: string | null }[],
  what: string,
): Lookup {
  const exact = rows.find((r) => r.name.toLowerCase() === term.toLowerCase())
  const only = rows.length === 1 ? rows[0] : undefined
  const found = exact ?? only
  if (found) return { found, problem: null }
  if (rows.length === 0) {
    return {
      found: null,
      problem: { not_found: `No ${what} by that name that you can open. Use "" for all.` },
    }
  }
  return { found: null, problem: { ambiguous: `Which ${what}?`, matches: rows.map((r) => r.name) } }
}

/** A project by name, within the person's companies and projects (and `entityId` when set). */
export async function findProject(
  ctx: ToolContext,
  name: string,
  entityId?: string,
): Promise<Lookup> {
  const term = name.trim()
  if (!term) return NONE
  // The shell's project filter: every page that filters by project uses this picker.
  const page = await projectOptions(ctx, { q: term, page: 1, pageSize: 6, entityId })
  return pick(
    term,
    page.items.map((p) => ({ id: p.id, name: p.name, entityId: p.entityId })),
    'project',
  )
}

/** A company by name, within the person's companies (the switcher's list). */
export async function findCompany(ctx: ToolContext, name: string): Promise<Lookup> {
  const term = name.trim()
  if (!term) return NONE
  // The organization's own name means all of it (the live eval: the model sent "Vento Homes Ltd"
  // for the whole group), unless a company of the person's is called that too.
  const all = term.toLowerCase() === ctx.organizationName.trim().toLowerCase()
  const page = await listEntities(ctx, { q: term, page: 1, pageSize: 6, status: 'active' })
  const exact = page.items.some((e) => e.name.toLowerCase() === term.toLowerCase())
  if (all && !exact) return NONE
  return pick(
    term,
    page.items.map((e) => ({ id: e.id, name: e.name, entityId: e.id })),
    'company',
  )
}

/** Company then project, the project inside the company; the first problem stops the part. */
export async function narrow(
  ctx: ToolContext,
  input: { company?: string; project?: string },
): Promise<{
  company: Found | null
  project: Found | null
  problem: Record<string, unknown> | null
}> {
  const company = await findCompany(ctx, input.company ?? '')
  if (company.problem) {
    // The model sometimes puts a project's name in `company` ("And in Parkview?", live eval of
    // 25 Dec): with no project given, a name no company has is tried as a project.
    const asProject =
      'not_found' in company.problem && !input.project?.trim()
        ? await findProject(ctx, input.company ?? '')
        : null
    if (asProject?.found) return { company: null, project: asProject.found, problem: null }
    return { company: null, project: null, problem: company.problem }
  }
  const project = await findProject(ctx, input.project ?? '', company.found?.id)
  return { company: company.found, project: project.found, problem: project.problem }
}

/** "Parkview Residences" or "Victoria Gardens Dev. Ltd" for a basis line; '' for all. */
export function whereOf(n: { company: Found | null; project: Found | null }): string {
  return n.project?.name ?? n.company?.name ?? ''
}

/**
 * The ids for a page link's search (`?entity=` / `?project=`), only what was chosen. A chosen
 * project also carries its company as `entity`, so a replayed link re-checks the person's company
 * limits, not only their project limits.
 */
export function searchOf(n: { company: Found | null; project: Found | null }) {
  const entity = n.project?.entityId ?? n.company?.id
  return {
    ...(entity && { entity }),
    ...(n.project && { project: n.project.id }),
  }
}
