import {
  defaultPermissions,
  defaultRole,
  defaultRoleAllows,
  FEATURES,
  PERMISSION_MODULES,
  type PermissionSet,
  SYSTEM_ROLE_KEYS,
  type SystemRoleKey,
} from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { NAV_FLAGS, navAccess } from '@/test/nav-access'
import {
  canView,
  footerNav,
  isAvailable,
  mobileTabs,
  moreItems,
  NAV,
  type NavItem,
  navItem,
  navTag,
  sidebarSections,
  tabTarget,
  visibleNav,
  workspaceModules,
} from './nav'
import { NAV_PATHS } from './nav-paths'

// The 3a tables: an internal organization with every module available.
const perms = (key: SystemRoleKey) => navAccess(defaultPermissions(defaultRole(key)))
const permsOf = (permissions: PermissionSet | null) => navAccess(permissions)
const rolePerms = (key: SystemRoleKey) => defaultPermissions(defaultRole(key))
const labels = (items: { label: string }[]) => items.map((i) => i.label)

describe('sidebar', () => {
  it.each(SYSTEM_ROLE_KEYS)('shows exactly the modules %s can view, in spec order', (key) => {
    const expected = NAV.filter(
      (i) =>
        i.group !== 'footer' &&
        i.gate === undefined &&
        (i.module === null || defaultRoleAllows(key, i.module, 'view')),
    )
    const shown = sidebarSections(perms(key)).flatMap((s) => s.items)
    expect(labels(shown)).toEqual(labels(expected))
  })

  it('puts Home first, then the modules, without group headings on screen', () => {
    expect(sidebarSections(perms('owner')).map((s) => s.heading)).toEqual(['Overview', 'Modules'])
    expect(labels(sidebarSections(perms('hr'))[1]?.items ?? [])).toEqual([
      'HR & payroll',
      'Documents',
    ])
  })

  it('never shows a module the role cannot view', () => {
    expect(labels(visibleNav(perms('sales')))).not.toContain('HR & payroll')
    expect(labels(visibleNav(perms('hr')))).toEqual(['Home', 'HR & payroll', 'Documents'])
  })

  it('shows only Home to someone with no permissions', () => {
    expect(labels(visibleNav(permsOf(null)))).toEqual(['Home'])
  })
})

describe('mobile tabs', () => {
  const expected: Record<SystemRoleKey, string[]> = {
    // Without Approvals (it shows for everyone who approves); see 'approvals' below.
    owner: ['Home', 'Projects', 'Reports', 'Sales'],
    admin: ['Home', 'Projects', 'Reports', 'Sales'],
    land_legal: ['Home', 'Land & title', 'Documents', 'Compliance'],
    project_manager: ['Home', 'Site diary', 'Projects', 'Documents'],
    sales: ['Home', 'Sales', 'Documents', 'Compliance'],
    finance: ['Home', 'Finance', 'Sales', 'Reports'],
    hr: ['Home', 'HR & payroll', 'Documents'],
    facility: ['Home', 'Estates', 'Projects', 'Documents'],
    viewer: ['Home', 'Projects', 'Sales', 'Reports'],
  }

  it.each(SYSTEM_ROLE_KEYS)('match the spec table for %s', (key) => {
    expect(labels(mobileTabs(perms(key), key))).toEqual(expected[key])
  })

  it('gives a custom role its first three modules in sidebar order', () => {
    const custom = { ...rolePerms('viewer'), land: [] } satisfies PermissionSet
    expect(labels(mobileTabs(permsOf(custom), null))).toEqual([
      'Home',
      'Projects',
      'Estates',
      'Sales',
    ])
  })

  it('drops a priority module the role cannot view', () => {
    const noSales = { ...rolePerms('sales'), sales: [] } satisfies PermissionSet
    expect(labels(mobileTabs(permsOf(noSales), 'sales'))).toEqual([
      'Home',
      'Documents',
      'Compliance',
    ])
  })

  it('puts every other viewable module in More, and nothing twice', () => {
    for (const key of SYSTEM_ROLE_KEYS) {
      const tabs = labels(mobileTabs(perms(key), key))
      const more = labels(moreItems(perms(key), key))
      expect([...tabs, ...more].sort()).toEqual(labels(visibleNav(perms(key))).sort())
    }
  })
})

describe('site diary', () => {
  const withoutDiary = NAV_FLAGS.filter((f) => f !== 'projects.site_diary')

  it('gives project managers Home · Diary · Projects · Documents on phones', () => {
    const tabs = mobileTabs(perms('project_manager'), 'project_manager')
    expect(tabs.map((t) => t.mobileLabel ?? t.label)).toEqual([
      'Home',
      'Diary',
      'Projects',
      'Documents',
    ])
  })

  it('opens a new entry from the Diary tab for those who add entries', () => {
    expect(tabTarget(perms('project_manager'), navItem('diary'))).toBe('/diary/new')
    expect(tabTarget(perms('viewer'), navItem('diary'))).toBe('/diary')
    expect(tabTarget(perms('viewer'), navItem('projects'))).toBe('/projects')
  })

  it('shows nowhere without the site diary feature', () => {
    const access = navAccess(rolePerms('project_manager'), { features: withoutDiary })
    expect(labels(visibleNav(access))).not.toContain('Site diary')
    expect(labels(mobileTabs(access, 'project_manager'))).toEqual([
      'Home',
      'Projects',
      'Documents',
      'Compliance',
    ])
  })

  it("stays out of Home's workspace grid, which lists modules", () => {
    expect(labels(workspaceModules(perms('owner')))).not.toContain('Site diary')
  })
})

describe('material rates', () => {
  it('sits under Projects in the sidebar, after the Site diary, with BoQ and budget', () => {
    const items = labels(visibleNav(perms('owner')))
    expect(items.indexOf('Material rates')).toBe(items.indexOf('Site diary') + 1)
    expect(navItem('rates').to).toBe('/material-rates')
  })

  it('is in More on phones, not a tab, and not in the workspace grid', () => {
    for (const key of ['owner', 'project_manager', 'viewer'] as const) {
      expect(labels(mobileTabs(perms(key), key))).not.toContain('Material rates')
      expect(labels(moreItems(perms(key), key))).toContain('Material rates')
    }
    expect(labels(workspaceModules(perms('owner')))).not.toContain('Material rates')
  })

  it('shows nowhere without BoQ and budget, or without Projects view', () => {
    const noCosts = NAV_FLAGS.filter((f) => f !== 'projects.costs')
    expect(labels(visibleNav(navAccess(rolePerms('owner'), { features: noCosts })))).not.toContain(
      'Material rates',
    )
    expect(labels(visibleNav(perms('hr')))).not.toContain('Material rates')
  })
})

describe('vendors', () => {
  it('sits under Projects in the sidebar, after Material rates', () => {
    const items = labels(visibleNav(perms('owner')))
    expect(items.indexOf('Vendors')).toBe(items.indexOf('Material rates') + 1)
    expect(navItem('vendors').to).toBe('/vendors')
    expect(NAV_PATHS).toContain('/vendors')
  })

  it('is in More on phones, not a tab, and not in the workspace grid', () => {
    for (const key of ['owner', 'project_manager', 'viewer', 'finance'] as const) {
      expect(labels(mobileTabs(perms(key), key))).not.toContain('Vendors')
      expect(labels(moreItems(perms(key), key))).toContain('Vendors')
    }
    expect(labels(workspaceModules(perms('owner')))).not.toContain('Vendors')
  })

  it('shows nowhere without procurement, or without Projects view', () => {
    const noProcurement = NAV_FLAGS.filter((f) => f !== 'projects.procurement')
    expect(
      labels(visibleNav(navAccess(rolePerms('owner'), { features: noProcurement }))),
    ).not.toContain('Vendors')
    expect(labels(visibleNav(perms('hr')))).not.toContain('Vendors')
  })
})

describe('contacts', () => {
  it('sits under Sales in the sidebar, right after it, at /contacts', () => {
    const items = labels(visibleNav(perms('owner')))
    expect(items.indexOf('Contacts')).toBe(items.indexOf('Sales') + 1)
    expect(navItem('contacts')).toMatchObject({ to: '/contacts', module: 'sales', flag: 'sales' })
    expect(NAV_PATHS).toContain('/contacts')
  })

  it('is in More on phones, not a tab, and not in the workspace grid', () => {
    for (const key of ['owner', 'sales', 'viewer', 'finance'] as const) {
      expect(labels(mobileTabs(perms(key), key))).not.toContain('Contacts')
      expect(labels(moreItems(perms(key), key))).toContain('Contacts')
    }
    expect(labels(workspaceModules(perms('owner')))).not.toContain('Contacts')
  })

  it('shows wherever Sales does: nowhere without its flag or Sales view', () => {
    const noSales = NAV_FLAGS.filter((f) => f !== 'sales')
    expect(labels(visibleNav(navAccess(rolePerms('owner'), { features: noSales })))).not.toContain(
      'Contacts',
    )
    expect(labels(visibleNav(perms('hr')))).not.toContain('Contacts')
    expect(labels(visibleNav(perms('sales')))).toContain('Contacts')
  })
})

describe('purchase orders', () => {
  it('sits under Projects in the sidebar, right after Vendors, at /purchase-orders', () => {
    const items = labels(visibleNav(perms('owner')))
    expect(items.indexOf('Purchase orders')).toBe(items.indexOf('Vendors') + 1)
    expect(navItem('purchase-orders')).toMatchObject({
      to: '/purchase-orders',
      flag: 'projects.procurement',
      module: 'projects',
      sub: true,
    })
    expect(NAV_PATHS).toContain('/purchase-orders')
  })

  it('is in More on phones, not a tab, and not in the workspace grid', () => {
    for (const key of ['owner', 'project_manager', 'viewer', 'finance'] as const) {
      expect(labels(mobileTabs(perms(key), key))).not.toContain('Purchase orders')
      expect(labels(moreItems(perms(key), key))).toContain('Purchase orders')
    }
    expect(labels(workspaceModules(perms('owner')))).not.toContain('Purchase orders')
  })

  it('shows nowhere without procurement, or without Projects view', () => {
    const noProcurement = NAV_FLAGS.filter((f) => f !== 'projects.procurement')
    const off = navAccess(rolePerms('owner'), { features: noProcurement })
    expect(labels(visibleNav(off))).not.toContain('Purchase orders')
    expect(isAvailable(off, navItem('purchase-orders'))).toBe(false)
    expect(labels(visibleNav(perms('hr')))).not.toContain('Purchase orders')
  })
})

describe('approvals', () => {
  const withApprovals = (key: SystemRoleKey) => navAccess(rolePerms(key), { approvals: true })

  it('sits under Home in the sidebar for people who can see it', () => {
    expect(labels(sidebarSections(withApprovals('finance'))[0]?.items ?? [])).toEqual([
      'Home',
      'Approvals',
    ])
  })

  it('appears nowhere for people who neither approve nor asked', () => {
    expect(shownEverywhere(perms('sales'))).not.toContain('Approvals')
  })

  it("takes Sales' phone tab for owners and admins", () => {
    for (const key of ['owner', 'admin'] as const) {
      expect(labels(mobileTabs(withApprovals(key), key))).toEqual([
        'Home',
        'Approvals',
        'Projects',
        'Reports',
      ])
    }
  })

  it('lives in More for everyone else', () => {
    expect(labels(mobileTabs(withApprovals('finance'), 'finance'))).not.toContain('Approvals')
    expect(labels(moreItems(withApprovals('finance'), 'finance'))).toContain('Approvals')
  })

  it("stays out of Home's workspace grid", () => {
    expect(labels(workspaceModules(withApprovals('owner')))).not.toContain('Approvals')
  })
})

describe('sidebar footer', () => {
  it('shows Settings to owners and admins only, and Help to nobody until it exists', () => {
    for (const key of SYSTEM_ROLE_KEYS) {
      const expected = key === 'owner' || key === 'admin' ? ['Settings'] : []
      expect(labels(footerNav(perms(key)))).toEqual(expected)
    }
  })

  it('hides Settings while previewing a role that cannot view it', () => {
    const preview = navAccess(rolePerms('sales'))
    expect(labels(footerNav(preview))).toEqual([])
    expect(labels(moreItems(preview, 'sales'))).not.toContain('Settings')
  })

  it('reaches Settings from More on phones, never from the tabs', () => {
    expect(labels(mobileTabs(perms('owner'), 'owner'))).not.toContain('Settings')
    expect(labels(moreItems(perms('owner'), 'owner'))).toContain('Settings')
  })

  it('keeps the workspace grid to modules, without Home or the footer', () => {
    expect(labels(workspaceModules(perms('hr')))).toEqual(['HR & payroll', 'Documents'])
  })
})

describe('registry', () => {
  // Accounting is a tab inside Finance, not an area of its own (decisions 0055 and 0060); AI is
  // Ask, a panel opened from ⌘K, the top bar and More (decision 0070), not a sidebar area.
  it('maps every permission module but Accounting and AI to exactly one entry', () => {
    const modules = NAV.flatMap((i) => (i.module && !i.sub ? [i.module] : []))
    expect(modules.sort()).toEqual(
      PERMISSION_MODULES.filter((m) => m !== 'accounting' && m !== 'ai').sort(),
    )
  })

  it('uses only feature keys the catalog knows', () => {
    for (const flag of NAV_FLAGS) expect(Object.keys(FEATURES)).toContain(flag)
  })
})

const owner = rolePerms('owner')
const built = (item: NavItem): NavItem => ({ ...item, built: true })
const shownEverywhere = (access: ReturnType<typeof navAccess>) => [
  ...labels(sidebarSections(access).flatMap((s) => s.items)),
  ...labels(mobileTabs(access, 'owner')),
  ...labels(moreItems(access, 'owner')),
  ...labels(workspaceModules(access)),
]

describe('availability', () => {
  it('hides a module the organization does not have everywhere, even from an owner', () => {
    const access = navAccess(owner, { features: NAV_FLAGS.filter((f) => f !== 'sales') })
    expect(shownEverywhere(access)).not.toContain('Sales')
    expect(canView(access, navItem('sales'))).toBe(false)
    expect(isAvailable(access, navItem('sales'))).toBe(false)
  })

  it('shows only Home and core Settings to an organization with nothing available', () => {
    expect(labels(visibleNav(navAccess(owner, { features: [] })))).toEqual(['Home', 'Settings'])
  })

  it('shows unbuilt modules only to internal organizations', () => {
    const unbuilt = NAV_FLAGS.filter(
      (f) =>
        f !== 'land' &&
        f !== 'projects' &&
        f !== 'projects.site_diary' &&
        f !== 'projects.costs' &&
        f !== 'projects.procurement' &&
        f !== 'sales' &&
        f !== 'finance',
    )
    expect(labels(visibleNav(navAccess(owner, { internal: false, features: unbuilt })))).toEqual([
      'Home',
      'Settings',
    ])
    // Land & title, Projects, Sales and Finance are built: a customer organization with them sees them, untagged.
    expect(labels(visibleNav(navAccess(owner, { internal: false })))).toEqual([
      'Home',
      'Land & title',
      'Projects',
      'Site diary',
      'Material rates',
      'Vendors',
      'Purchase orders',
      'Sales',
      'Contacts',
      'Finance',
      'Settings',
    ])
    expect(canView(navAccess(owner, { internal: false }), built(navItem('sales')))).toBe(true)
  })

  it('keeps unbuilt core entries hidden, even in internal organizations', () => {
    expect(isAvailable(navAccess(owner), navItem('help'))).toBe(false)
  })

  it('still hides an available module the role cannot view', () => {
    const access = navAccess(rolePerms('hr'), { internal: false })
    expect(isAvailable(access, built(navItem('sales')))).toBe(true)
    expect(canView(access, built(navItem('sales')))).toBe(false)
  })
})

describe('tags', () => {
  it('tags an unbuilt module Soon, ahead of early access', () => {
    const access = navAccess(owner, { earlyAccess: ['facility'] })
    expect(navTag(access, navItem('estates'))).toBe('soon')
  })

  it('tags a built module reached early as Early access', () => {
    const access = navAccess(owner, { earlyAccess: ['sales'] })
    expect(navTag(access, built(navItem('sales')))).toBe('early_access')
  })

  it('gives a released built module and Home no tag', () => {
    expect(navTag(navAccess(owner), built(navItem('sales')))).toBeNull()
    expect(navTag(navAccess(owner), navItem('home'))).toBeNull()
  })
})

describe('addresses', () => {
  it('lists every registry address in the guard list, in order', () => {
    expect(NAV.map((i) => i.to)).toEqual([...NAV_PATHS])
  })
})
