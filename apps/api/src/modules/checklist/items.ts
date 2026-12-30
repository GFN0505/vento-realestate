import type { ChecklistItem, ChecklistItemKey, FeatureKey } from '@vento/shared'

/**
 * What the checklist reads, in one query per Home visit. A brick that adds an item adds the
 * fact it needs here and to `loadFacts` in checklist.service.ts.
 */
export type ChecklistFacts = {
  organizationName: string
  /** Any active entity exists (organization-wide). */
  hasEntity: boolean
  /** The oldest active entity within the viewer's own limit, if any: never a name they can't see. */
  firstEntityName: string | null
  /** Entities of any status (an archived company still counts as set up). */
  entityCount: number
  /** Someone answered "We only have one company". */
  singleCompanyConfirmed: boolean
  viewerTwoStepOn: boolean
  /** Active members other than the viewer, and the earliest one's name. */
  otherMembers: number
  firstOtherName: string | null
  /** Distinct emails ever invited to this organization. */
  invitedPeople: number
  /**
   * A project exists within the viewer's projectScope (archived included: it was set up). Not
   * organization-wide: a member limited to companies or projects never learns of others'.
   */
  hasProject: boolean
  /** The first project within the viewer's projectScope, if any: never a name they can't see. */
  firstProjectName: string | null
  /** Sales slice 1: live units within the viewer's projectScope. */
  unitCount: number
  /** Projects in scope with live units. */
  unitProjectCount: number
  /**
   * The project the units item is about: the first in scope with units, else the first live
   * project in scope (where to add them). Never one the viewer can't see.
   */
  firstUnitsProject: { id: string; name: string } | null
  /** Finance slice 3: live companies in the viewer's scope, and how many have started books. */
  booksCompanies: number
  booksStarted: number
  /** The oldest live company in scope whose books haven't started, if any. */
  firstUnstartedCompany: { id: string; name: string } | null
  /** Finance slice 11: live companies in scope with an open naira sale, and those connected. */
  paystackCompanies: number
  paystackConnected: number
  /** The oldest such company without a live Paystack connection, if any. */
  firstUnconnectedCompany: { id: string; name: string } | null
}

/** Who is looking, for items only some viewers can act on. */
export type ChecklistViewer = {
  allEntities: boolean
  /** An owner or admin whose role can create projects (Projects slice 1). */
  setsUpProjects: boolean
  /** Can add units (Sales create; Sales slice 1). */
  addsUnits: boolean
  /** Accounting edit, not limited to projects (Finance slice 3; decision 0060). */
  startsBooks: boolean
  /** Finance edit, not limited to projects (Finance slice 11). */
  connectsPaystack: boolean
}

export type ChecklistEntry = {
  key: ChecklistItemKey
  /** The feature the item belongs to: shown only while it's available. null = platform. */
  feature: FeatureKey | null
  /** Shown only to these viewers; every viewer when absent. */
  visibleTo?(viewer: ChecklistViewer): boolean
  /** Shown only once the step can be taken (units need a project); always when absent. */
  relevant?(facts: ChecklistFacts): boolean
  check(facts: ChecklistFacts): Omit<ChecklistItem, 'key'>
}

const people = (n: number) => (n === 1 ? '1 person' : `${n} people`)

/** Setup checklist items in display order. Done comes from data; nobody ticks anything. */
export const CHECKLIST_ITEMS: readonly ChecklistEntry[] = [
  {
    key: 'organization',
    feature: null,
    check: (f) => ({ done: true, detail: f.organizationName }),
  },
  {
    key: 'first_entity',
    feature: null,
    check: (f) => ({ done: f.hasEntity, detail: f.hasEntity ? f.firstEntityName : null }),
  },
  {
    // Adding companies needs access to every company, so only those viewers see it.
    key: 'other_companies',
    feature: null,
    visibleTo: (v) => v.allEntities,
    check: (f) => {
      if (f.entityCount >= 2) return { done: true, detail: `${f.entityCount} companies` }
      if (f.singleCompanyConfirmed) {
        return { done: true, detail: f.firstEntityName ? `Just ${f.firstEntityName}` : null }
      }
      return { done: false, detail: null }
    },
  },
  {
    key: 'two_step',
    feature: null,
    check: (f) => ({ done: f.viewerTwoStepOn, detail: f.viewerTwoStepOn ? 'On for you' : null }),
  },
  {
    key: 'invite_team',
    feature: null,
    check: (f) => {
      if (f.otherMembers > 0) {
        const detail =
          f.otherMembers === 1 && f.firstOtherName
            ? `${f.firstOtherName} joined`
            : `${people(f.otherMembers)} joined`
        return { done: true, detail }
      }
      if (f.invitedPeople > 0) return { done: true, detail: `${people(f.invitedPeople)} invited` }
      return { done: false, detail: null }
    },
  },
  {
    // "Create your first project" → New project.
    key: 'first_project',
    feature: 'projects',
    visibleTo: (v) => v.setsUpProjects,
    check: (f) => ({ done: f.hasProject, detail: f.hasProject ? f.firstProjectName : null }),
  },
  {
    // "Add units to {project}" → Add units (Sales slice 1), once there's a project to add them to.
    key: 'first_units',
    feature: 'sales',
    visibleTo: (v) => v.addsUnits,
    relevant: (f) => f.firstUnitsProject !== null,
    check: (f) => {
      const project = f.firstUnitsProject ?? undefined
      if (f.unitCount === 0) return { done: false, detail: null, ...(project && { project }) }
      const n = f.unitCount === 1 ? '1 unit' : `${f.unitCount.toLocaleString('en-NG')} units`
      const where =
        f.unitProjectCount === 1 && project ? project.name : `${f.unitProjectCount} projects`
      return { done: true, detail: `${n} in ${where}`, ...(project && { project }) }
    },
  },
  {
    // "Start your books for {company}" → Books settings (Finance slice 3), until every company in
    // the viewer's scope has started.
    key: 'start_books',
    feature: 'finance.ledger',
    visibleTo: (v) => v.startsBooks,
    relevant: (f) => f.booksCompanies > 0,
    check: (f) => {
      const entity = f.firstUnstartedCompany ?? undefined
      if (entity) return { done: false, detail: null, entity }
      const n = f.booksStarted === 1 ? '1 company' : `${f.booksStarted} companies`
      return { done: true, detail: `Started for ${n}` }
    },
  },
  {
    // "Connect Paystack for {company}" → Settings → Integrations (Finance slice 11), while a
    // company in scope with an open naira sale has no live connection.
    key: 'connect_paystack',
    feature: 'finance.paystack',
    visibleTo: (v) => v.connectsPaystack,
    relevant: (f) => f.paystackCompanies > 0,
    check: (f) => {
      const entity = f.firstUnconnectedCompany ?? undefined
      if (entity) return { done: false, detail: null, entity }
      const n = f.paystackConnected === 1 ? '1 company' : `${f.paystackConnected} companies`
      return { done: true, detail: `Connected for ${n}` }
    },
  },
]

/** The items this organization has the features for and this viewer may see, evaluated. */
export function evaluateChecklist(
  registry: readonly ChecklistEntry[],
  has: (feature: FeatureKey) => boolean,
  facts: ChecklistFacts,
  viewer: ChecklistViewer,
): ChecklistItem[] {
  return registry
    .filter((item) => item.feature === null || has(item.feature))
    .filter((item) => item.visibleTo?.(viewer) ?? true)
    .filter((item) => item.relevant?.(facts) ?? true)
    .map((item) => ({ key: item.key, ...item.check(facts) }))
}
