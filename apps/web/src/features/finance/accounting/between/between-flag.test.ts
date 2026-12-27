import { describe, expect, it, vi } from 'vitest'
import { Route } from '@/routes/_app/_shell/finance/accounting/between-companies'

const access = vi.hoisted(() => ({ features: new Set<string>() }))
vi.mock('@/features/preview/use-effective-permissions', () => ({
  effectiveAccessFrom: () => access,
}))

const visit = () => {
  const guard = Route.options.beforeLoad as (args: { context: object }) => void
  guard({ context: { queryClient: {} } })
}

describe('Between companies behind finance.intercompany', () => {
  it('does not exist without the feature, even with the ledger on', () => {
    access.features = new Set(['finance.ledger'])
    expect(visit).toThrow()
  })

  it('opens with it', () => {
    access.features = new Set(['finance.ledger', 'finance.intercompany'])
    expect(visit).not.toThrow()
  })
})
