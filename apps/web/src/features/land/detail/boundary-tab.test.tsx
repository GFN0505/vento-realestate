import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ParcelBoundary } from '@vento/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BoundaryTab } from './boundary-tab'
import { parcelFixture } from './parcel.fixture'

const api = vi.hoisted(() => ({
  land: { boundaries: { get: vi.fn() }, mapSetup: vi.fn() },
}))

vi.mock('@/lib/orpc', async () => {
  const { createTanstackQueryUtils } = await import('@orpc/tanstack-query')
  return { client: api, orpc: createTanstackQueryUtils(api as never) }
})
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children }: { children: React.ReactNode }) => <a href="/land/x">{children}</a>,
}))
vi.mock('../map/map-lazy', () => ({
  LazyBoundaryMap: (props: { label: string }) => <section aria-label={props.label} />,
}))

const BOUNDARY: ParcelBoundary = {
  parcelId: '0193a1b2-c3d4-7e5f-8a9b-000000000012',
  version: 1,
  coordinateSystem: {
    id: '0193a1b2-c3d4-7e5f-8a9b-000000000031',
    code: 'minna_utm_31n',
    label: 'Minna / UTM zone 31N',
    epsg: 26331,
    accuracyM: '15.00',
    transformation: 'Minna to WGS 84 (2), EPSG:1168',
  },
  beacons: [
    { label: 'SC/LA 4410', easting: '587580.67', northing: '714953.05' },
    { label: 'SC/LA 4411', easting: '587791.58', northing: '714967.57' },
    { label: null, easting: '587844.82', northing: '714829.27' },
  ],
  areaSqm: '41790.07',
  surveyPlanAreaSqm: '42000.00',
  comparison: {
    against: 'survey_plan',
    targetSqm: '42000.00',
    differencePercent: '0.5',
    withinTolerance: true,
  },
  ring: [
    [3.79, 6.47],
    [3.8, 6.47],
    [3.8, 6.46],
  ],
  bbox: [3.79, 6.46, 3.8, 6.47],
  outsideAreaOfUse: false,
  outsideState: false,
  overlaps: [
    {
      parcelId: '0193a1b2-c3d4-7e5f-8a9b-000000000007',
      name: 'Admiralty Way plot',
      reference: 'P-0007',
      overlapSqm: '1200.00',
      sameSystem: true,
    },
  ],
  hiddenOverlap: true,
  moreOverlaps: false,
  setAt: '2026-12-12T09:30:00.000Z',
  setBy: { name: 'Ngozi Adeyemi' },
}

beforeEach(() => {
  vi.clearAllMocks()
  api.land.mapSetup.mockResolvedValue({ tiles: null, coordinateSystems: [], defaults: {} })
})

function renderTab(onEdit: (() => void) | null) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <BoundaryTab parcel={parcelFixture()} onEdit={onEdit} onIntent={vi.fn()} actionBelow />
    </QueryClientProvider>,
  )
}

describe('the Boundary tab', () => {
  it('shows the map, how closely it’s placed, the area check, overlaps, the beacons and who set them', async () => {
    api.land.boundaries.get.mockResolvedValue(BOUNDARY)
    renderTab(vi.fn())

    expect(
      await screen.findByRole('region', { name: "Map of Plot 22, Folu Ayo's boundary" }),
    ).toBeVisible()
    expect(
      screen.getByText(
        'Minna / UTM zone 31N · shown on the map to within about 15 m; the beacons are the legal boundary',
      ),
    ).toBeVisible()
    expect(screen.getByText(/· Matches the survey plan$/)).toBeVisible()
    expect(screen.getByText(/^Overlaps Admiralty Way plot by about 0\.12 ha\./)).toBeVisible()
    expect(
      screen.getByText(
        "May overlap a parcel in a company you can't see. Ask an owner to check it.",
      ),
    ).toBeVisible()
    const table = screen.getByRole('table', { name: 'Beacons' })
    expect(within(table).getByRole('rowheader', { name: 'Beacon 3' })).toBeVisible()
    expect(within(table).getByText('587,580.67')).toBeVisible()
    expect(screen.getByText('Set by Ngozi Adeyemi · 12 Dec 2026')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Edit boundary' })).toBeVisible()
  })

  it('offers Add boundary when there is none, to those who can', async () => {
    api.land.boundaries.get.mockResolvedValue(null)
    const onEdit = vi.fn()
    renderTab(onEdit)

    expect(
      await screen.findByText(
        'No boundary yet. Type or paste the beacons from the survey plan to see this parcel on the map.',
      ),
    ).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Add boundary' }))
    expect(onEdit).toHaveBeenCalledOnce()
  })

  it('says only that none is recorded to a viewer, with no actions', async () => {
    api.land.boundaries.get.mockResolvedValue(null)
    renderTab(null)

    expect(await screen.findByText('No boundary recorded yet.')).toBeVisible()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('offers Try again when it couldn’t load', async () => {
    api.land.boundaries.get.mockRejectedValue(new TypeError('Failed to fetch'))
    renderTab(null)

    expect(
      await screen.findByText("The boundary couldn't load. Check your connection and try again."),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
  })
})
