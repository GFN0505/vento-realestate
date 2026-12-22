import { describe, expect, it, vi } from 'vitest'
import { withRollback } from '@/test/db'
import { vendorsWorld } from './vendors.test-world'

// Until purchase orders exist (PR 4) nothing counts as open, so the archive refusal is proved
// through the seam: openPoCount answers what PR 4 will.
const open = vi.hoisted(() => ({ count: 0 }))
vi.mock('./vendors-read', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./vendors-read')>()),
  openPoCount: async () => open.count,
}))

describe('archiving a vendor with open purchase orders', () => {
  it.each([
    [1, 'BUA Distributors Ltd has 1 open PO. Close or cancel it before archiving.'],
    [3, 'BUA Distributors Ltd has 3 open POs. Close or cancel them before archiving.'],
  ])('refuses with %i open and names how many', (count, message) =>
    withRollback(async (tx) => {
      open.count = count
      const w = await vendorsWorld(tx)
      await expect(w.client.projects.vendors.archive({ id: w.bua.id })).rejects.toMatchObject({
        code: 'CONFLICT',
        message,
        data: { reason: 'vendor_has_open_pos' },
      })
      expect((await w.client.projects.vendors.get({ id: w.bua.id })).archivedAt).toBeNull()
    }),
  )

  it('still answers an archived vendor as archived when archived twice with POs open', () =>
    withRollback(async (tx) => {
      open.count = 0
      const w = await vendorsWorld(tx)
      await w.client.projects.vendors.archive({ id: w.bua.id })
      open.count = 2
      await expect(w.client.projects.vendors.archive({ id: w.bua.id })).resolves.toMatchObject({
        archivedAt: expect.any(String),
      })
    }))
})
