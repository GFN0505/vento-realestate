import type { QueryClient } from '@tanstack/react-query'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FeatureKey, SystemRoleKey } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { Command, CommandList } from '@vento/ui/ui/command'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ProjectCommands } from '@/features/projects/project-commands'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { VendorCommands } from './vendor-commands'

const nav = vi.hoisted(() => ({ navigate: vi.fn() }))

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ navigate: nav.navigate, history: { location: { state: {} } } }),
  useRouterState: ({ select }: { select: (s: { matches: never[] }) => unknown }) =>
    select({ matches: [] }),
}))
vi.mock('@/features/entity/use-current-entity', () => ({
  useCurrentEntity: () => ({ entity: null, locked: false }),
}))
holdNetwork()

const features = (...keys: FeatureKey[]) => keys.map((key) => ({ key, earlyAccess: false }))
const PROCUREMENT = features('projects', 'projects.costs', 'projects.procurement')
const BUA = {
  id: '0193a000-0000-7000-8000-000000000801',
  name: 'BUA Distributors Ltd',
  roles: ['vendor'],
}

// What the search for `bua` answers, put where the palette's query reads it (fresh for 30 s).
const found = (items: (typeof BUA)[]) => (queryClient: QueryClient) =>
  queryClient.setQueryData(
    orpc.projects.vendors.list.queryOptions({
      input: { page: 1, pageSize: 5, search: 'bua', archived: false },
    }).queryKey,
    { items, page: 1, pageSize: 5, total: items.length } as never,
  )

function palette(role: SystemRoleKey, search: string, flags = PROCUREMENT, items = [BUA]) {
  renderWithMe(
    <Command shouldFilter={false}>
      <CommandList>
        <ProjectCommands search={search} close={vi.fn()} />
      </CommandList>
    </Command>,
    testMe(role, { features: flags }),
    undefined,
    found(items),
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  nav.navigate.mockResolvedValue(undefined)
})

describe('⌘K and vendors', () => {
  it('offers Add vendor to a project manager, which opens the sheet', async () => {
    palette('project_manager', '')
    await userEvent.click(await screen.findByRole('option', { name: /^Add vendor/ }))
    expect(nav.navigate).toHaveBeenCalledWith(
      expect.objectContaining({ to: '/vendors/{-$vendorId}', search: { sheet: 'new' } }),
    )
  })

  it.each([
    ['without procurement', 'project_manager', features('projects', 'projects.costs')],
    ['for a viewer', 'viewer', PROCUREMENT],
    ['for a member without Projects', 'hr', PROCUREMENT],
  ] as const)('has no Add vendor %s', async (_label, role, flags) => {
    palette(role, '', flags)
    await Promise.resolve()
    expect(screen.queryByRole('option', { name: /^Add vendor/ })).not.toBeInTheDocument()
  })

  it('finds vendors by name from two letters, and opens the one chosen', async () => {
    palette('viewer', 'bua')
    await userEvent.click(await screen.findByRole('option', { name: /BUA Distributors Ltd/ }))
    expect(nav.navigate).toHaveBeenCalledWith({
      to: '/vendors/{-$vendorId}',
      params: { vendorId: BUA.id },
    })
  })

  it('does not search for a single letter', async () => {
    palette('viewer', 'b')
    await new Promise((r) => setTimeout(r, 300))
    expect(screen.queryByText('Vendors found')).not.toBeInTheDocument()
  })

  it('shows no vendor group without procurement or Projects, and asks nothing', async () => {
    const { unmount } = renderWithMe(
      <Command>
        <CommandList>
          <VendorCommands search="bua" close={vi.fn()} />
        </CommandList>
      </Command>,
      testMe('project_manager', { features: features('projects') }),
      undefined,
      found([BUA]),
    )
    await new Promise((r) => setTimeout(r, 300))
    expect(screen.queryByText('Vendors found')).not.toBeInTheDocument()
    unmount()
    renderWithMe(
      <Command>
        <CommandList>
          <VendorCommands search="bua" close={vi.fn()} />
        </CommandList>
      </Command>,
      testMe('hr', { features: PROCUREMENT }),
      undefined,
      found([BUA]),
    )
    await new Promise((r) => setTimeout(r, 300))
    expect(screen.queryByText('Vendors found')).not.toBeInTheDocument()
  })

  it('says nothing when no vendor matches', async () => {
    palette('viewer', 'bua', PROCUREMENT, [])
    await new Promise((r) => setTimeout(r, 300))
    expect(screen.queryByText('Vendors found')).not.toBeInTheDocument()
  })
})
