import type { FeatureKey, PermissionModule, PermissionSet, SystemRoleKey } from '@vento/shared'
import {
  BadgeCheck,
  Building,
  Building2,
  ChartColumn,
  ClipboardList,
  FileText,
  House,
  LifeBuoy,
  type LucideIcon,
  MapPin,
  NotebookPen,
  Package,
  Settings,
  ShieldCheck,
  Tag,
  Users,
  Wallet,
} from 'lucide-react'
import { can } from '@/lib/permissions'
import type { NavPath } from './nav-paths'

export type { NavPath }

/*
 * The one navigation registry (plan 6.2). The sidebar, phone tabs, More sheet, ⌘K, Home and the
 * 404/403 guards all read it, so a module can never show in one place and not another.
 * An entry shows when it's available to the organization (released and in its plan, from `me`)
 * and the role can view it (decision 12). Anything else appears nowhere: a typed link to an
 * unavailable module is a 404, to one the role can't view a 403.
 */

export type NavKey =
  | 'home'
  | 'approvals'
  | 'land'
  | 'projects'
  | 'diary'
  | 'rates'
  | 'vendors'
  | 'purchase-orders'
  | 'estates'
  | 'sales'
  | 'contacts'
  | 'finance'
  | 'hr'
  | 'compliance'
  | 'documents'
  | 'reports'
  | 'settings'
  | 'help'

/** `footer` items sit at the bottom of the sidebar (Settings, Help); `main` is Home and modules. */
type NavGroup = 'main' | 'footer'

export type NavItem = {
  key: NavKey
  /** null = Home, which every member sees. */
  module: PermissionModule | null
  /** The feature catalog key that releases and sells it; null = core (in every plan). */
  flag: FeatureKey | null
  /**
   * A code fact: the real page exists. Unbuilt modules show "Soon" and the Coming soon page,
   * to internal organizations only; unbuilt core entries (Settings, Help) show to nobody.
   */
  built: boolean
  label: string
  to: NavPath
  icon: LucideIcon
  group: NavGroup
  /** A few words for Home's workspace grid. */
  summary?: string
  /**
   * Shown only when `me` says so, whatever the role's permissions (Approvals: the role approves
   * somewhere, or the person asked for an approval lately). Cosmetic: the server filters rows.
   */
  gate?: 'approvals'
  /**
   * A page inside another module (Site diary in Projects): it shares that module's permission
   * and isn't a module of its own (not in Home's workspace grid, not the module's entry).
   */
  sub?: true
  /** Phones: where the tab goes, when not `to` (the Diary tab opens the entry form). */
  mobileTo?: string
  /** Phones: the tab's shorter label. */
  mobileLabel?: string
}

export const NAV: readonly NavItem[] = [
  {
    key: 'home',
    flag: null,
    built: true,
    module: null,
    label: 'Home',
    to: '/',
    icon: House,
    group: 'main',
  },
  {
    // Not a module: a queue across modules (spec). Owners and admins get it as a phone tab.
    key: 'approvals',
    flag: null,
    built: true,
    module: null,
    label: 'Approvals',
    to: '/approvals',
    icon: BadgeCheck,
    group: 'main',
    gate: 'approvals',
  },
  {
    key: 'land',
    flag: 'land',
    built: true,
    module: 'land',
    label: 'Land & title',
    to: '/land',
    summary: 'Parcels, titles and encumbrances',
    icon: MapPin,
    group: 'main',
  },
  {
    key: 'projects',
    flag: 'projects',
    built: true,
    module: 'projects',
    label: 'Projects',
    to: '/projects',
    summary: 'Phases, budgets and the site diary',
    icon: Building2,
    group: 'main',
  },
  {
    // Slice 2: the site diary across the member's projects. Its phone tab opens a new entry
    // for those who add them (plan §8).
    key: 'diary',
    flag: 'projects.site_diary',
    built: true,
    module: 'projects',
    sub: true,
    label: 'Site diary',
    mobileLabel: 'Diary',
    to: '/diary',
    mobileTo: '/diary/new',
    icon: NotebookPen,
    group: 'main',
  },
  {
    // Slice 3: the organization's dated prices, inside Projects (phones: in More).
    key: 'rates',
    flag: 'projects.costs',
    built: true,
    module: 'projects',
    sub: true,
    label: 'Material rates',
    to: '/material-rates',
    icon: Package,
    group: 'main',
  },
  {
    // Slice 4: vendors and contractors, inside Projects (phones: in More). Users, an icon
    // already in Home's first load (owner, 6 Dec: no new icon for the budget); HR & payroll
    // shares it until HR ships its own.
    key: 'vendors',
    flag: 'projects.procurement',
    built: true,
    module: 'projects',
    sub: true,
    label: 'Vendors',
    to: '/vendors',
    icon: Users,
    group: 'main',
  },
  {
    // Every purchase order across the viewer's projects (owner, 7 Dec 2026), inside Projects
    // (phones: in More). ClipboardList, as ⌘K's PO results and the Purchases tab use it, so it
    // doesn't read as Documents (FileText); about 0.2 KB of Home's first load (UI review).
    key: 'purchase-orders',
    flag: 'projects.procurement',
    built: true,
    module: 'projects',
    sub: true,
    label: 'Purchase orders',
    to: '/purchase-orders',
    icon: ClipboardList,
    group: 'main',
  },
  {
    key: 'estates',
    flag: 'facility',
    built: false,
    module: 'facility',
    label: 'Estates',
    to: '/estates',
    summary: 'Service charge and maintenance',
    icon: Building,
    group: 'main',
  },
  {
    key: 'sales',
    flag: 'sales',
    built: true,
    module: 'sales',
    label: 'Sales',
    to: '/sales',
    summary: 'Leads, units and subscriptions',
    icon: Tag,
    group: 'main',
  },
  {
    // Sales slice 2 (owner answer 9): one list of every person and company the viewer's roles
    // may see, and each contact's profile, which is also a buyer's page. Inside Sales: it shares
    // Sales view and its flag, and isn't in the workspace grid (phones: in More). Users, an icon
    // already in Home's first load (code review: no new icon for the budget), as Vendors does.
    key: 'contacts',
    flag: 'sales',
    built: true,
    module: 'sales',
    sub: true,
    label: 'Contacts',
    to: '/contacts',
    icon: Users,
    group: 'main',
  },
  {
    // Payments slice 2: Receipts and Bank accounts; Finance slice 1: the Overview.
    key: 'finance',
    flag: 'finance',
    built: true,
    module: 'finance',
    label: 'Finance',
    to: '/finance',
    // Accounting joins the summary when finance.ledger is general (until then most don't have it).
    summary: 'Overview, receipts and bank accounts',
    icon: Wallet,
    group: 'main',
  },
  {
    key: 'hr',
    flag: 'hr',
    built: false,
    module: 'hr',
    label: 'HR & payroll',
    to: '/hr',
    summary: 'Staff and payroll',
    icon: Users,
    group: 'main',
  },
  {
    key: 'compliance',
    flag: 'compliance',
    built: false,
    module: 'compliance',
    label: 'Compliance',
    to: '/compliance',
    summary: 'Permits, buyer KYC and AML',
    icon: ShieldCheck,
    group: 'main',
  },
  {
    key: 'documents',
    flag: 'documents',
    built: false,
    module: 'documents',
    label: 'Documents',
    to: '/documents',
    summary: 'Contracts and letters',
    icon: FileText,
    group: 'main',
  },
  {
    key: 'reports',
    flag: 'analytics',
    built: false,
    module: 'analytics',
    label: 'Reports',
    to: '/reports',
    summary: 'Dashboards and board packs',
    icon: ChartColumn,
    group: 'main',
  },
  {
    // Owners and admins by default (settings view); opens its first section (Team in 3b).
    key: 'settings',
    flag: null,
    built: true,
    module: 'settings',
    label: 'Settings',
    to: '/settings',
    icon: Settings,
    group: 'footer',
  },
  {
    // Hidden until the help centre exists.
    key: 'help',
    flag: null,
    built: false,
    module: null,
    label: 'Help',
    to: '/help',
    icon: LifeBuoy,
    group: 'footer',
  },
]

/** Spec table "Mobile tabs": the modules after Home, in priority order, per built-in role. */
export const MOBILE_TAB_PRIORITY: Record<SystemRoleKey, readonly NavKey[]> = {
  // Brick 4: Approvals takes Sales' tab for owners and admins, who approve daily on a phone.
  owner: ['approvals', 'projects', 'reports', 'sales'],
  admin: ['approvals', 'projects', 'reports', 'sales'],
  land_legal: ['land', 'documents', 'compliance'],
  project_manager: ['diary', 'projects', 'documents', 'compliance'],
  sales: ['sales', 'documents', 'compliance'],
  finance: ['finance', 'sales', 'reports'],
  hr: ['hr', 'documents'],
  facility: ['estates', 'projects', 'documents'],
  viewer: ['projects', 'sales', 'reports'],
}

const MAX_MODULE_TABS = 3

/** What navigation is derived from: the role's permissions and the organization's features. */
export type NavAccess = {
  permissions: PermissionSet | null
  /** Features available to the organization (released and entitled), from `me`. */
  features: ReadonlyMap<FeatureKey, { earlyAccess: boolean }>
  /** Vento's own organizations: they also see unbuilt modules, tagged "Soon". */
  internal: boolean
  /** `me.canSeeApprovals`, narrowed by a previewed role. Absent = hidden. */
  approvals?: boolean
  /** No company limits (organization-wide pages such as the audit log). Absent = limited. */
  allEntities?: boolean
  /** Limited to projects: company-level pages (Accounting) aren't theirs. Absent = not limited. */
  projectLimited?: boolean
}

/** The organization has it: a typed link to anything else is a 404, whatever the role. */
export function isAvailable(access: NavAccess, item: NavItem): boolean {
  if (item.flag === null) return item.built
  if (!access.features.has(item.flag)) return false
  return item.built || access.internal
}

/** Available, and the role can view it (decision 12). */
export function canView(access: NavAccess, item: NavItem): boolean {
  if (!isAvailable(access, item)) return false
  if (item.gate === 'approvals' && access.approvals !== true) return false
  return item.module === null || can(access.permissions, item.module, 'view')
}

/** The sidebar's first group: Home and Approvals. */
const OVERVIEW = new Set<NavKey>(['home', 'approvals'])

export type NavTag = 'soon' | 'early_access'

/** "Soon" wins: an unbuilt page has nothing to try early. A trial carries no tag (spec). */
export function navTag(access: NavAccess, item: NavItem): NavTag | null {
  if (!item.built) return 'soon'
  if (item.flag && access.features.get(item.flag)?.earlyAccess) return 'early_access'
  return null
}

/** Home plus every module the organization has and the role can view, in sidebar order. */
export function visibleNav(access: NavAccess): NavItem[] {
  return NAV.filter((item) => canView(access, item))
}

/**
 * Home, then the role's modules after a gap. No group headings: even an owner's ten entries
 * read at a glance, and headings were noise (UI review). The labels stay for screen readers.
 */
export function sidebarSections(access: NavAccess): { heading: string; items: NavItem[] }[] {
  const items = visibleNav(access).filter((i) => i.group !== 'footer')
  return [
    { heading: 'Overview', items: items.filter((i) => OVERVIEW.has(i.key)) },
    { heading: 'Modules', items: items.filter((i) => !OVERVIEW.has(i.key)) },
  ].filter((section) => section.items.length > 0)
}

/**
 * Home plus up to three modules; custom roles get their first three in sidebar order. Approvals
 * is a tab only where the role's priority names it; everyone else finds it in More.
 */
export function mobileTabs(access: NavAccess, roleKey: SystemRoleKey | null): NavItem[] {
  const viewable = visibleNav(access)
  const priority = roleKey ? MOBILE_TAB_PRIORITY[roleKey] : null
  const modules = viewable.filter(
    (item) =>
      item.group !== 'footer' &&
      item.key !== 'home' &&
      (item.key !== 'approvals' || priority?.includes('approvals') === true),
  )
  // A page inside a module (Site diary) is a tab only where the role's priority names it.
  const picked = priority
    ? priority.flatMap((key) => modules.filter((item) => item.key === key))
    : modules.filter((item) => !item.sub)
  const home = viewable.filter((item) => item.key === 'home')
  return [...home, ...picked.slice(0, MAX_MODULE_TABS)]
}

/** Settings (owners and admins by default) and Help, at the bottom of the sidebar. */
export function footerNav(access: NavAccess): NavItem[] {
  return visibleNav(access).filter((item) => item.group === 'footer')
}

/** The modules for Home's "Your workspace" grid: the sidebar's modules, without Overview. */
export function workspaceModules(access: NavAccess): NavItem[] {
  return visibleNav(access).filter(
    (item) => item.group !== 'footer' && !OVERVIEW.has(item.key) && !item.sub,
  )
}

/** Where a phone tab goes: the Diary tab opens a new entry only for those who can add one. */
export function tabTarget(access: NavAccess, item: NavItem): string {
  if (!item.mobileTo || !item.module) return item.to
  return can(access.permissions, item.module, 'create') ? item.mobileTo : item.to
}

/** The role's modules that didn't fit in the tabs, for the More sheet. */
export function moreItems(access: NavAccess, roleKey: SystemRoleKey | null): NavItem[] {
  const tabs = new Set(mobileTabs(access, roleKey).map((item) => item.key))
  return visibleNav(access).filter((item) => !tabs.has(item.key))
}

/** For things tied to a module (Home numbers, recent pages): shown only where its entry is. */
export function canViewModule(access: NavAccess, module: PermissionModule): boolean {
  const item = navItemForModule(module)
  return item ? canView(access, item) : can(access.permissions, module, 'view')
}

export function navItemForModule(module: PermissionModule): NavItem | undefined {
  return NAV.find((item) => item.module === module && !item.sub)
}

export function navItem(key: NavKey): NavItem {
  const item = NAV.find((i) => i.key === key)
  if (!item) throw new Error(`Unknown nav key ${key}`)
  return item
}
