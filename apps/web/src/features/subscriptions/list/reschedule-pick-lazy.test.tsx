import { screen } from '@testing-library/react'
import type { FeatureKey, SystemRoleKey } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { ReschedulePick } from './reschedule-pick-lazy'

const address = vi.hoisted(() => ({ dropSheet: vi.fn(), closeSheet: vi.fn() }))
vi.mock('../use-subscriptions-address', () => ({ useSubscriptionsAddress: () => address }))
vi.mock('../subscriptions-route', () => ({
  subscriptionsRoute: { useNavigate: () => vi.fn(), useSearch: () => ({}) },
}))
holdNetwork()

beforeEach(() => {
  address.dropSheet.mockReset()
  address.closeSheet.mockReset()
})

const features = (...keys: FeatureKey[]) => keys.map((key) => ({ key, earlyAccess: false }))

function show(role: SystemRoleKey, flags = features('finance')) {
  renderWithMe(
    <ReschedulePick search={{ sheet: 'reschedule-pick' }} />,
    testMe(role, { features: flags }),
  )
}

describe('?sheet=reschedule-pick', () => {
  it('opens the picker for Sales edit with finance on', async () => {
    show('sales')
    expect(await screen.findByRole('heading', { name: 'Reschedule plan' })).toBeVisible()
    expect(address.dropSheet).not.toHaveBeenCalled()
  })

  it.each(['viewer', 'finance'] as const)('drops it from the address for %s', (role) => {
    show(role)
    expect(address.dropSheet).toHaveBeenCalled()
    expect(screen.queryByRole('heading', { name: 'Reschedule plan' })).toBeNull()
  })

  it('drops it with finance off', () => {
    show('sales', [])
    expect(address.dropSheet).toHaveBeenCalled()
  })
})
