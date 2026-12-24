import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PriceSheetLink, PriceSheetView } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { LinkSection } from './link-section'
import { priceSheetQuery } from './price-sheet-queries'

const api = vi.hoisted(() => ({ createLink: vi.fn(), turnOffLink: vi.fn(), restoreLink: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { sales: { priceSheet: api } },
}))
vi.mock('sonner', () => {
  const toast = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() })
  return { toast }
})
holdNetwork()

const PROJECT = '01900000-0000-7000-8000-000000000001'
const URL = 'https://app.example/p/Xk3abcdefghijklmnopqrs'
const link: PriceSheetLink = {
  id: '01900000-0000-7000-8000-000000000002',
  url: URL,
  createdAt: '2026-12-08T13:05:00.000Z',
  createdByName: 'Grace Umeh',
  turnedOffAt: null,
  restorableUntil: null,
}

function view(over: Partial<PriceSheetView> = {}): PriceSheetView {
  return {
    project: { id: PROJECT, name: 'Victoria Gardens Phase 2' },
    state: 'ready',
    available: 18,
    total: 60,
    asAt: '2026-12-08T13:05:00.000Z',
    list: { name: 'Phase 2 prices', since: '2026-11-01' },
    leftOut: { blocked: 0, blocks: [], needsParcel: false, noPrice: 0 },
    link: null,
    can: { share: true, manageLink: true, editBranding: false },
    ...over,
  }
}

function renderSection(v: PriceSheetView, canShareLinks = true) {
  return renderWithMe(
    <LinkSection view={v} canShareLinks={canShareLinks} />,
    testMe('sales'),
    undefined,
    (qc) => qc.setQueryData(priceSheetQuery(PROJECT).queryKey, v),
  )
}

beforeEach(() => vi.clearAllMocks())

describe('the share link section', () => {
  it('creates a link and says who can see what', async () => {
    api.createLink.mockResolvedValue({ link })
    const { queryClient } = renderSection(view())
    await userEvent.click(screen.getByRole('button', { name: 'Create link' }))
    expect(api.createLink).toHaveBeenCalledWith({ projectId: PROJECT })
    expect(toast.success).toHaveBeenCalledWith(
      'Link created. Anyone with it sees available units and prices.',
      expect.anything(),
    )
    expect(queryClient.getQueryData(priceSheetQuery(PROJECT).queryKey)).toMatchObject({ link })
  })

  it('copies the live link', async () => {
    const user = userEvent.setup()
    renderSection(view({ link }))
    expect(screen.getByRole('textbox', { name: 'Share link' })).toHaveValue(URL)
    await user.click(screen.getByRole('button', { name: 'Copy link' }))
    expect(await navigator.clipboard.readText()).toBe(URL)
    expect(toast.success).toHaveBeenCalledWith('Link copied', expect.anything())
  })

  it('turns the link off at once, with Undo bringing the same address back', async () => {
    const off = { ...link, url: null, turnedOffAt: '2026-12-08T14:00:00.000Z' }
    api.turnOffLink.mockResolvedValue({ link: off })
    api.restoreLink.mockResolvedValue({ link })
    renderSection(view({ link }))
    await userEvent.click(screen.getByRole('button', { name: 'Turn off link' }))
    expect(api.turnOffLink).toHaveBeenCalledWith({ projectId: PROJECT })
    const [words, options] = vi.mocked(toast).mock.calls[0] ?? []
    expect(words).toBe('Link turned off')
    const undo = (options as unknown as { action: { onClick: () => void } }).action
    undo.onClick()
    await waitFor(() => expect(api.restoreLink).toHaveBeenCalledWith({ linkId: link.id }))
  })

  it('offers no controls to someone without Sales edit, only who made the link', () => {
    renderSection(view({ link: { ...link, url: null } }), false)
    expect(screen.queryByRole('button', { name: 'Create link' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Turn off link' })).toBeNull()
    expect(screen.getByText('Created by Grace Umeh on 8 Dec 2026')).toBeVisible()
  })

  it("can't create a link while the project has no current price list", () => {
    renderSection(view({ state: 'no_list', list: null }))
    expect(screen.getByRole('button', { name: 'Create link' })).toBeDisabled()
  })
})
