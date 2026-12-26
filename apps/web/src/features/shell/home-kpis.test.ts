import { defaultPermissions, defaultRole, SYSTEM_ROLE_KEYS } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { NAV_FLAGS, navAccess } from '@/test/nav-access'
import {
  HOME_KPIS,
  homeHasProjectParts,
  homeKpis,
  needsFinanceHome,
  needsLandHome,
  needsProjectsHome,
  needsSalesHome,
  showsAttention,
  showsFinanceSection,
  showsLandSection,
  showsProjectsSection,
  showsSalesQueue,
  showsSalesSection,
  waitingModules,
} from './home-kpis'
import { kpiNote } from './kpi-note'

const perms = (key: (typeof SYSTEM_ROLE_KEYS)[number]) => defaultPermissions(defaultRole(key))
// An internal organization with every module: the 3a behaviour.
const all = (key: (typeof SYSTEM_ROLE_KEYS)[number]) => navAccess(perms(key))

describe('home numbers', () => {
  it.each(SYSTEM_ROLE_KEYS)('gives %s four numbers it can view', (key) => {
    // Without `finance.ledger` (not a nav flag) Finance's Cash stays the placeholder after it.
    const own = HOME_KPIS[key].filter((k) => k.live !== 'finance_cash')
    expect(homeKpis(all(key), key)).toEqual(own.slice(0, 4))
    expect(homeKpis(all(key), key)).toHaveLength(4)
  })

  it('gives Sales the Overdue tile fourth, and Sales booked there without finance', () => {
    expect(homeKpis(all('sales'), 'sales').map((k) => k.live)).toEqual([
      'sales_sold_month',
      'sales_units_available',
      'sales_offers',
      'sales_overdue',
    ])
    const noAgeing = navAccess(perms('sales'), {
      features: NAV_FLAGS.filter((f) => f !== 'finance'),
    })
    expect(homeKpis(noAgeing, 'sales').map((k) => k.label)).toEqual([
      'Sold this month',
      'Units available',
      'Offers waiting',
      'Sales booked',
    ])
  })

  it('makes the executives’ Overdue tile live', () => {
    expect(homeKpis(all('owner'), 'owner').find((k) => k.label === 'Overdue')?.live).toBe(
      'sales_overdue',
    )
  })

  it('never shows a number from a module the role cannot view, and still shows four', () => {
    const noFinance = { ...perms('owner'), finance: [] }
    const labels = homeKpis(navAccess(noFinance), 'owner').map((k) => k.label)
    expect(labels).toHaveLength(4)
    expect(labels.slice(0, 3)).toEqual(['Project completion', 'Overdue', 'Sales booked'])
    expect(homeKpis(navAccess(noFinance), 'owner').every((k) => k.module !== 'finance')).toBe(true)
  })

  it('gives a custom role four tiles from what it can view', () => {
    const kpis = homeKpis(all('sales'), null)
    expect(kpis).toHaveLength(4)
    expect(kpis.every((k) => perms('sales')[k.module].includes('view'))).toBe(true)
  })

  it('shows nothing to someone who can view no modules', () => {
    expect(homeKpis(navAccess(null), null)).toEqual([])
  })

  it('never shows a number from a module the organization does not have', () => {
    const noFinance = navAccess(perms('owner'), {
      features: NAV_FLAGS.filter((f) => f !== 'finance'),
    })
    expect(homeKpis(noFinance, 'owner').every((k) => k.module !== 'finance')).toBe(true)
    const unbuilt = NAV_FLAGS.filter(
      (f) => f !== 'land' && f !== 'projects' && f !== 'sales' && f !== 'finance',
    )
    expect(
      homeKpis(navAccess(perms('owner'), { internal: false, features: unbuilt }), 'owner'),
    ).toEqual([])
  })

  it('names the modules the numbers wait for', () => {
    // Every executive number is live (Collected this month since slice 7).
    expect(waitingModules(HOME_KPIS.owner)).toEqual([])
    // Finance's Overdue is live; its Cash and Month-end close still wait, as does Compliance's.
    expect(waitingModules(HOME_KPIS.finance)).toEqual(['finance', 'compliance'])
    expect(kpiNote(['Finance', 'Compliance'], true)).toBe(
      'More numbers appear as Finance and Compliance go live.',
    )
    expect(waitingModules(HOME_KPIS.sales)).toEqual([])
    expect(waitingModules([])).toEqual([])
    expect(kpiNote(['Finance', 'Sales'])).toBe('Numbers appear as Finance and Sales go live.')
    expect(kpiNote(['Sales'])).toBe('Numbers appear as Sales goes live.')
    expect(kpiNote([])).toBeNull()
  })

  it('fills the live numbers from Land & title, Projects, Sales and Finance', () => {
    const live = [...new Set(Object.values(HOME_KPIS).flat())].filter((k) => k.live)
    expect(live).toEqual([
      {
        label: 'Project completion',
        icon: 'gauge',
        module: 'projects',
        live: 'projects_completion',
      },
      {
        label: 'Collected this month',
        icon: 'hand-coins',
        module: 'finance',
        live: 'finance_collected',
      },
      {
        label: 'Overdue',
        icon: 'calendar-clock',
        module: 'sales',
        live: 'sales_overdue',
        flag: 'finance',
      },
      { label: 'Sales booked', icon: 'key-round', module: 'sales', live: 'sales_booked' },
      { label: 'Titles in progress', icon: 'scroll-text', module: 'land', live: 'land_titles' },
      {
        label: 'Encumbrances blocking sales',
        icon: 'shield-alert',
        module: 'land',
        live: 'land_encumbrances',
      },
      { label: 'Project progress', icon: 'gauge', module: 'projects', live: 'projects_progress' },
      { label: 'On site today', icon: 'hard-hat', module: 'projects', live: 'projects_on_site' },
      {
        label: 'POs in approval',
        icon: 'clipboard-check',
        module: 'projects',
        live: 'projects_pos',
      },
      { label: 'Open issues', icon: 'triangle-alert', module: 'projects', live: 'projects_issues' },
      { label: 'Sold this month', icon: 'trending-up', module: 'sales', live: 'sales_sold_month' },
      {
        label: 'Units available',
        icon: 'building-2',
        module: 'sales',
        live: 'sales_units_available',
      },
      { label: 'Offers waiting', icon: 'file-pen', module: 'sales', live: 'sales_offers' },
      {
        label: 'Cash, all companies',
        icon: 'landmark',
        module: 'finance',
        live: 'finance_cash',
        flag: 'finance.ledger',
      },
      { label: 'Overdue', icon: 'calendar-clock', module: 'finance', live: 'finance_overdue' },
    ])
  })

  it('puts Finance’s Overdue and Collected in placeholders’ slots, and drops them without finance', () => {
    expect(homeKpis(all('finance'), 'finance').map((k) => k.live ?? k.label)).toEqual([
      'Cash, all companies',
      'finance_overdue',
      'Receipts held for AML',
      'finance_collected',
    ])
    const noFinance = navAccess(perms('finance'), {
      features: NAV_FLAGS.filter((f) => f !== 'finance'),
    })
    expect(homeKpis(noFinance, 'finance').some((k) => k.module === 'finance')).toBe(false)
  })

  it('makes Cash, all companies live with the ledger, in the same slot (Finance slice 4, Q6)', () => {
    const ledger = navAccess(perms('finance'), { features: [...NAV_FLAGS, 'finance.ledger'] })
    expect(homeKpis(ledger, 'finance').map((k) => k.live ?? k.label)).toEqual([
      'finance_cash',
      'finance_overdue',
      'Receipts held for AML',
      'finance_collected',
    ])
    expect(waitingModules(homeKpis(ledger, 'finance'))).toEqual(['compliance'])
  })

  it("puts the site diary's tiles in the project manager's slots 2 and 4, purchasing's in 3", () => {
    expect(HOME_KPIS.project_manager.map((k) => k.live ?? null)).toEqual([
      'projects_progress',
      'projects_on_site',
      'projects_pos',
      'projects_issues',
    ])
  })

  it("keeps the blocking tile in the board's slot, after Titles in progress", () => {
    expect(HOME_KPIS.land_legal.map((k) => k.label).slice(0, 2)).toEqual([
      'Titles in progress',
      'Encumbrances blocking sales',
    ])
  })

  it('stops naming a module once one of its tiles is live', () => {
    expect(waitingModules(HOME_KPIS.land_legal)).toEqual(['documents'])
    const landOnly = HOME_KPIS.land_legal.filter((k) => k.module === 'land')
    expect(waitingModules(landOnly)).toEqual([])
  })
})

describe("Home's module sections", () => {
  const as = (key: (typeof SYSTEM_ROLE_KEYS)[number]) => ({ ...all(key), roleKey: key })

  it('gives Finance create the refund queue, and the owner Collected this month’s read', () => {
    expect(showsFinanceSection(as('finance'))).toBe(true)
    expect(needsFinanceHome(as('finance'))).toBe(true)
    expect(showsFinanceSection(as('owner'))).toBe(false)
    expect(needsFinanceHome(as('owner'))).toBe(true)
    expect(needsFinanceHome(as('sales'))).toBe(false)
    const viewOnly = { ...perms('finance'), finance: ['view'] }
    const reader = {
      ...navAccess(viewOnly as ReturnType<typeof perms>),
      roleKey: 'finance' as const,
    }
    expect(showsFinanceSection(reader)).toBe(false)
    const off = navAccess(perms('finance'), { features: NAV_FLAGS.filter((f) => f !== 'finance') })
    expect(needsFinanceHome({ ...off, roleKey: 'finance' })).toBe(false)
  })

  it("gives Sales the Availability panel, and the owner Sales booked's read", () => {
    expect(showsSalesSection(as('sales'))).toBe(true)
    expect(needsSalesHome(as('sales'))).toBe(true)
    expect(needsSalesHome(as('owner'))).toBe(true)
    expect(needsSalesHome(as('land_legal'))).toBe(false)
  })

  it('gives the applications queue to whoever can accept or decline, owners and admins too', () => {
    const on = (key: (typeof SYSTEM_ROLE_KEYS)[number], p = perms(key)) => ({
      ...navAccess(p, { features: [...NAV_FLAGS, 'sales.applications'] }),
      roleKey: key,
    })
    expect(showsSalesQueue(on('sales'))).toBe(true)
    expect(showsSalesSection(on('owner'))).toBe(true)
    expect(showsSalesSection(on('admin'))).toBe(true)
    expect(showsSalesQueue(on('viewer'))).toBe(false)
    expect(showsSalesSection(on('viewer'))).toBe(false)
    // Sales create without Compliance edit can't accept, and without Sales edit can't decline.
    const createOnly = { ...perms('sales'), sales: ['view', 'create'], compliance: ['view'] }
    expect(showsSalesQueue(on('sales', createOnly as ReturnType<typeof perms>))).toBe(false)
  })

  it('gives the allocation queue to Sales edit with Sales alone, and no one without Sales', () => {
    expect(showsSalesQueue(as('sales'))).toBe(true)
    expect(showsSalesSection(as('owner'))).toBe(true)
    expect(showsSalesQueue(as('viewer'))).toBe(false)
    const createOnly = { ...perms('sales'), sales: ['view', 'create'], compliance: ['view'] }
    const roleKey = 'sales' as const
    const created = navAccess(createOnly as ReturnType<typeof perms>)
    expect(showsSalesQueue({ ...created, roleKey })).toBe(false)
    const noSales = navAccess(perms('sales'), {
      features: NAV_FLAGS.filter((f) => f !== 'sales'),
    })
    expect(showsSalesQueue({ ...noSales, roleKey })).toBe(false)
  })

  it('leaves the Sales chunk out where the organization has no Sales', () => {
    const noSales = {
      ...navAccess(perms('sales'), { features: NAV_FLAGS.filter((f) => f !== 'sales') }),
      roleKey: 'sales' as const,
    }
    expect(needsSalesHome(noSales)).toBe(false)
  })

  it('gives Land & legal its section and no one else', () => {
    expect(showsLandSection(as('land_legal'))).toBe(true)
    expect(needsLandHome(as('land_legal'))).toBe(true)
    for (const key of ['owner', 'admin', 'sales', 'project_manager'] as const) {
      expect(showsLandSection(as(key))).toBe(false)
    }
  })

  it('gives the project manager the projects section and its tile', () => {
    expect(showsProjectsSection(as('project_manager'))).toBe(true)
    expect(needsProjectsHome(as('project_manager'))).toBe(true)
  })

  it.each(['owner', 'admin', 'viewer'] as const)(
    'gives %s the projects section (Budget variance) with BoQ and budget',
    (key) => {
      expect(showsProjectsSection(as(key))).toBe(true)
      const noCosts = navAccess(perms(key), {
        features: NAV_FLAGS.filter((f) => f !== 'projects.costs'),
      })
      expect(showsProjectsSection({ ...noCosts, roleKey: key })).toBe(false)
    },
  )

  it('gives no one else the projects section', () => {
    for (const key of ['land_legal', 'sales', 'finance', 'hr', 'facility'] as const) {
      expect(showsProjectsSection(as(key))).toBe(false)
    }
  })

  it('loads Projects for the executive set through Project completion', () => {
    expect(needsProjectsHome(as('owner'))).toBe(true)
    expect(needsProjectsHome(as('viewer'))).toBe(true)
    expect(needsProjectsHome(as('land_legal'))).toBe(false)
  })

  it.each(['owner', 'admin'] as const)('gives %s Needs attention', (key) => {
    expect(showsAttention(as(key))).toBe(true)
  })

  it('keeps Needs attention when only one of its two modules is there', () => {
    const noProjects = navAccess(perms('owner'), {
      features: NAV_FLAGS.filter((f) => f !== 'projects'),
    })
    expect(showsAttention({ ...noProjects, roleKey: 'owner' })).toBe(true)
    expect(homeHasProjectParts({ ...noProjects, roleKey: 'owner' })).toBe(false)
  })

  it('keeps Needs attention from an admin who can view neither module', () => {
    const access = navAccess({ ...perms('admin'), land: [], projects: [] })
    expect(showsAttention({ ...access, roleKey: 'admin' })).toBe(false)
  })

  it('shows the project filter on Homes with project parts only', () => {
    expect(homeHasProjectParts(as('project_manager'))).toBe(true)
    expect(homeHasProjectParts(as('owner'))).toBe(true)
    expect(homeHasProjectParts(as('land_legal'))).toBe(false)
    expect(homeHasProjectParts(as('finance'))).toBe(false)
  })
})
