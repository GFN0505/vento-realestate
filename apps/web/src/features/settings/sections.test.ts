import { defaultPermissions, defaultRole, type FeatureKey } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import {
  type SettingsSection,
  settingsLanding,
  showsSettingsNav,
  visibleSections,
} from './sections'

const access = (key: 'owner' | 'admin' | 'sales', allEntities = true) => ({
  permissions: defaultPermissions(defaultRole(key)),
  allEntities,
})

const fake = (label: string): SettingsSection => ({
  key: 'team',
  label,
  group: 'organization',
  to: '/settings/team',
  can: () => true,
})

describe('settings sections', () => {
  it('lists the organization sections, then My security, for owners and admins', () => {
    const order = [
      'Organization',
      'Companies',
      'Branding',
      'Team',
      'Roles & permissions',
      'Approval rules',
      'Audit log',
      'My security',
    ]
    expect(visibleSections(access('owner')).map((s) => s.label)).toEqual(order)
    expect(visibleSections(access('admin')).map((s) => s.label)).toEqual(order)
  })

  it('hides the audit log from an admin limited to some companies', () => {
    const labels = visibleSections(access('admin', false)).map((s) => s.label)
    expect(labels).toContain('Approval rules')
    expect(labels).not.toContain('Audit log')
  })

  it('lists only My security for a role without settings view, with no sub-navigation', () => {
    const sections = visibleSections(access('sales'))
    expect(sections.map((s) => s.label)).toEqual(['My security'])
    expect(showsSettingsNav(sections)).toBe(false)
  })

  it('opens Payment plans to Finance (no Settings) for Automatic reminders, only with finance', () => {
    const finance = { permissions: defaultPermissions(defaultRole('finance')), allEntities: true }
    const flags = (...keys: FeatureKey[]) =>
      new Map(keys.map((k) => [k, { earlyAccess: false }] as const))
    const on = flags('sales', 'finance')
    expect(visibleSections({ ...finance, features: on }).map((s) => s.label)).toEqual([
      'Payment plans',
      'My security',
    ])
    const off = flags('sales')
    expect(visibleSections({ ...finance, features: off }).map((s) => s.label)).toEqual([
      'My security',
    ])
  })

  it('sends /settings to My security for a role without settings view, on any screen', () => {
    const sections = visibleSections(access('sales'))
    expect(settingsLanding(sections, false)).toBe('/settings/security')
    expect(settingsLanding(sections, true)).toBe('/settings/security')
  })

  it('keeps My security last, in its own group after the organization sections', () => {
    const sections = visibleSections(access('owner'))
    expect(sections.at(-1)?.group).toBe('personal')
    expect(sections.slice(0, -1).every((s) => s.group === 'organization')).toBe(true)
  })

  it('opens Organization on larger screens and the section list on phones', () => {
    const sections = visibleSections(access('owner'))
    expect(showsSettingsNav(sections)).toBe(true)
    expect(settingsLanding(sections, false)).toBe('/settings/organization')
    expect(settingsLanding(sections, true)).toBe('list')
  })

  it('draws no sub-navigation and opens the section directly while there is one', () => {
    const one = [fake('Team')]
    expect(showsSettingsNav(one)).toBe(false)
    expect(settingsLanding(one, false)).toBe('/settings/team')
    expect(settingsLanding(one, true)).toBe('/settings/team')
  })

  it('has nowhere to land without a section', () => {
    expect(settingsLanding([], false)).toBeNull()
  })

  it('adds Sales for people who see Settings and Sales, where the organization has Sales', () => {
    const features = new Map([['sales', { earlyAccess: false }]]) as never
    const labels = (a: Parameters<typeof visibleSections>[0]) =>
      visibleSections(a).map((x) => x.label)
    expect(labels({ ...access('admin'), features })).toContain('Sales')
    expect(labels(access('admin'))).not.toContain('Sales')
    // Sales staff have no Settings: no settings page, so /settings still lands on My security.
    expect(labels({ ...access('sales'), features })).not.toContain('Sales')
  })

  it('adds Payment plans beside Sales, under the same conditions', () => {
    const features = new Map([['sales', { earlyAccess: false }]]) as never
    const labels = (a: Parameters<typeof visibleSections>[0]) =>
      visibleSections(a).map((x) => x.label)
    expect(labels({ ...access('owner'), features }).slice(-3)).toEqual([
      'Sales',
      'Payment plans',
      'My security',
    ])
    expect(labels(access('owner'))).not.toContain('Payment plans')
    expect(labels({ ...access('sales'), features })).not.toContain('Payment plans')
  })

  it('opens Integrations to Finance view with Paystack, never to a member limited to projects', () => {
    const finance = { permissions: defaultPermissions(defaultRole('finance')), allEntities: false }
    const flags = (...keys: FeatureKey[]) =>
      new Map(keys.map((k) => [k, { earlyAccess: false }] as const))
    const on = flags('finance', 'finance.paystack')
    expect(visibleSections({ ...finance, features: on }).map((s) => s.label)).toContain(
      'Integrations',
    )
    expect(
      visibleSections({ ...finance, features: flags('finance') }).map((s) => s.label),
    ).not.toContain('Integrations')
    expect(
      visibleSections({ ...finance, features: on, projectLimited: true }).map((s) => s.label),
    ).not.toContain('Integrations')
    const sales = { ...access('sales'), features: on }
    expect(visibleSections(sales).map((s) => s.label)).not.toContain('Integrations')
  })
})
