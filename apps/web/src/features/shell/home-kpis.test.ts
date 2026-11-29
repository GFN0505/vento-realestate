import { defaultPermissions, defaultRole, SYSTEM_ROLE_KEYS } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { NAV_FLAGS, navAccess } from '@/test/nav-access'
import { HOME_KPIS, homeKpis, kpiNote, needsLandHome, showsLandSection } from './home-kpis'

const perms = (key: (typeof SYSTEM_ROLE_KEYS)[number]) => defaultPermissions(defaultRole(key))
// An internal organization with every module: the 3a behaviour.
const all = (key: (typeof SYSTEM_ROLE_KEYS)[number]) => navAccess(perms(key))

describe('home numbers', () => {
  it.each(SYSTEM_ROLE_KEYS)('gives %s four numbers it can view', (key) => {
    expect(homeKpis(all(key), key)).toEqual(HOME_KPIS[key])
    expect(homeKpis(all(key), key)).toHaveLength(4)
  })

  it('never shows a number from a module the role cannot view, and still shows four', () => {
    const noFinance = { ...perms('owner'), finance: [] }
    const labels = homeKpis(navAccess(noFinance), 'owner').map((k) => k.label)
    expect(labels).toHaveLength(4)
    expect(labels.slice(0, 2)).toEqual(['Overdue', 'Units sold'])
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
    const noLand = NAV_FLAGS.filter((f) => f !== 'land')
    expect(
      homeKpis(navAccess(perms('owner'), { internal: false, features: noLand }), 'owner'),
    ).toEqual([])
  })

  it('names the modules the numbers wait for', () => {
    const label = (m: string) => (m === 'finance' ? 'Finance' : 'Sales')
    expect(kpiNote(HOME_KPIS.owner, label)).toBe('Numbers appear as Finance and Sales go live.')
    expect(kpiNote(HOME_KPIS.sales, label)).toBe('Numbers appear as Sales goes live.')
    expect(kpiNote([], label)).toBeNull()
  })

  it('fills Titles in progress and Encumbrances blocking sales from Land & title', () => {
    const live = Object.values(HOME_KPIS)
      .flat()
      .filter((k) => k.live)
    expect(live).toEqual([
      { label: 'Titles in progress', icon: 'scroll-text', module: 'land', live: 'land_titles' },
      {
        label: 'Encumbrances blocking sales',
        icon: 'shield-alert',
        module: 'land',
        live: 'land_encumbrances',
      },
    ])
  })

  it("keeps the blocking tile in the board's slot, after Titles in progress", () => {
    expect(HOME_KPIS.land_legal.map((k) => k.label).slice(0, 2)).toEqual([
      'Titles in progress',
      'Encumbrances blocking sales',
    ])
  })

  it('stops naming a module once one of its tiles is live', () => {
    const label = (m: string) => (m === 'land' ? 'Land & title' : 'Documents')
    expect(kpiNote(HOME_KPIS.land_legal, label)).toBe('Numbers appear as Documents goes live.')
    const landOnly = HOME_KPIS.land_legal.filter((k) => k.module === 'land')
    expect(kpiNote(landOnly, label)).toBeNull()
  })
})

describe("Home's Land & title section", () => {
  const as = (key: (typeof SYSTEM_ROLE_KEYS)[number]) => ({ ...all(key), roleKey: key })

  it.each(['land_legal', 'owner', 'admin'] as const)('shows it to %s', (key) => {
    expect(showsLandSection(as(key))).toBe(true)
    expect(needsLandHome(as(key))).toBe(true)
  })

  it.each(['sales', 'finance', 'viewer', 'project_manager'] as const)(
    'keeps it from %s, who has no land items on Home yet',
    (key) => {
      expect(showsLandSection(as(key))).toBe(false)
    },
  )

  it('keeps it from an owner whose organization has no Land & title', () => {
    const noLand = navAccess(perms('owner'), {
      features: NAV_FLAGS.filter((f) => f !== 'land'),
    })
    expect(showsLandSection({ ...noLand, roleKey: 'owner' })).toBe(false)
  })

  it('keeps it from an admin who cannot view Land & title', () => {
    const access = navAccess({ ...perms('admin'), land: [] })
    expect(showsLandSection({ ...access, roleKey: 'admin' })).toBe(false)
  })
})
