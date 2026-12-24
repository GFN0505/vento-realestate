import { ORPCError } from '@orpc/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CheckBoundaryOutput, MapSetup, ParcelBoundary } from '@vento/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { parcelFixture } from '../detail/parcel.fixture'
import { boundaryQuery } from '../parcels-queries'
import { BoundarySheet } from './boundary-sheet'

const MINNA_31 = '0193a1b2-c3d4-7e5f-8a9b-000000000031'
const WEST_BELT = '0193a1b2-c3d4-7e5f-8a9b-000000000391'

const api = vi.hoisted(() => ({
  land: {
    boundaries: { get: vi.fn(), check: vi.fn(), set: vi.fn(), remove: vi.fn() },
    mapSetup: vi.fn(),
    // Every list a saved parcel refreshes (refreshParcel), so their keys exist.
    parcels: { get: vi.fn(), map: vi.fn(), activity: vi.fn(), list: vi.fn(), nameTaken: vi.fn() },
    documents: { versions: vi.fn() },
    home: vi.fn(),
    blockers: vi.fn(),
  },
}))
const net = vi.hoisted(() => ({ online: true }))

vi.mock('@/lib/orpc', async () => {
  const { createTanstackQueryUtils } = await import('@orpc/tanstack-query')
  return { client: api, orpc: createTanstackQueryUtils(api as never) }
})
vi.mock('@vento/ui/lib/connection', async (importOriginal) => {
  const real = await importOriginal<typeof import('@vento/ui/lib/connection')>()
  return {
    ...real,
    connection: { ...real.connection, isOnline: () => net.online, reportNetworkFailure: () => {} },
    useOnline: () => net.online,
  }
})
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({ status: 'idle' }),
  Link: ({ children }: { children: React.ReactNode }) => <a href="/land/x">{children}</a>,
}))
// Leaflet doesn't run in jsdom; the map frame's own lines are tested in map-fallback.test.tsx.
vi.mock('../map/map-lazy', () => ({
  LazyBoundaryMap: (props: { label: string }) => <section aria-label={props.label} />,
}))

const SETUP: MapSetup = {
  tiles: null,
  coordinateSystems: [
    {
      id: MINNA_31,
      code: 'minna_utm_31n',
      label: 'Minna / UTM zone 31N',
      epsg: 26331,
      note: 'As on most Lagos survey plans',
      accuracyM: '15.00',
    },
    {
      id: WEST_BELT,
      code: 'minna_west_belt',
      label: 'Minna / Nigeria West Belt',
      epsg: 26391,
      note: null,
      accuracyM: '15.00',
    },
  ],
  defaults: { Lagos: MINNA_31 },
}

const CHECKED: CheckBoundaryOutput = {
  areaSqm: '41790.07',
  ring: [
    [3.79, 6.47],
    [3.8, 6.47],
    [3.8, 6.46],
  ],
  bbox: [3.79, 6.46, 3.8, 6.47],
  outsideAreaOfUse: false,
  outsideState: false,
  swapSuggested: false,
  overlaps: [],
  hiddenOverlap: false,
  moreOverlaps: false,
}

const PLOT_22 = [
  'SC/LA 4410\t587580.67\t714953.05',
  'SC/LA 4411\t587791.58\t714967.57',
  'SC/LA 4412\t587844.82\t714829.27',
  'SC/LA 4413\t587716.90\t714773.95',
  'SC/LA 4414\t587562.69\t714806.45',
].join('\n')

beforeEach(() => {
  vi.clearAllMocks()
  net.online = true
  api.land.boundaries.get.mockResolvedValue(null)
  api.land.mapSetup.mockResolvedValue(SETUP)
  api.land.boundaries.check.mockResolvedValue(CHECKED)
})

function renderSheet(parcel = parcelFixture(), seed?: (queryClient: QueryClient) => void) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  seed?.(queryClient)
  const onClose = vi.fn()
  render(
    <QueryClientProvider client={queryClient}>
      <BoundarySheet open parcel={parcel} allowed onClose={onClose} />
    </QueryClientProvider>,
  )
  return { onClose }
}

/** A saved boundary as `boundaries.get` answers it. */
function savedBoundary(
  version: number,
  beacons: { label: string; easting: string; northing: string }[],
): ParcelBoundary {
  return {
    ...CHECKED,
    parcelId: parcelFixture().id,
    version,
    coordinateSystem: {
      id: MINNA_31,
      code: 'minna_utm_31n',
      label: 'Minna / UTM zone 31N',
      epsg: 26331,
      accuracyM: '15.00',
      transformation: 'Minna to WGS 84 (2), EPSG:1168',
    },
    beacons,
    surveyPlanAreaSqm: null,
    comparison: {
      against: 'size',
      targetSqm: '42000.00',
      differencePercent: '0.5',
      withinTolerance: true,
    },
    setAt: '2026-11-29T09:00:00.000Z',
    setBy: { name: 'Ngozi Adeyemi' },
  }
}

async function pasteBeacons() {
  const sheet = await screen.findByRole('dialog', { name: 'Add boundary' })
  await userEvent.click(await within(sheet).findByRole('textbox', { name: 'Easting, Beacon 1' }))
  await userEvent.paste(PLOT_22)
  return sheet
}

describe('Edit boundary over a cached boundary', () => {
  it('edits what the server has now, and saves against that version, never the cached one', async () => {
    const old = savedBoundary(1, [
      { label: 'OLD 1', easting: '587580.67', northing: '714953.05' },
      { label: 'OLD 2', easting: '587791.58', northing: '714967.57' },
      { label: 'OLD 3', easting: '587844.82', northing: '714829.27' },
    ])
    const latest = savedBoundary(
      2,
      PLOT_22.split('\n').map((row) => {
        const [label = '', easting = '', northing = ''] = row.split('\t')
        return { label, easting, northing }
      }),
    )
    api.land.boundaries.get.mockResolvedValue(latest)
    api.land.boundaries.set.mockResolvedValue(latest)
    // The page's parcel is as stale as the cache: it still says version 1.
    const parcel = parcelFixture({ boundaryVersion: 1 })
    renderSheet(parcel, (qc) => qc.setQueryData(boundaryQuery(parcel.id).queryKey, old))

    const sheet = await screen.findByRole('dialog')
    expect(await within(sheet).findByRole('textbox', { name: 'Easting, SC/LA 4414' })).toBeVisible()
    expect(within(sheet).queryByDisplayValue('OLD 1')).toBeNull()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save boundary' }))

    await waitFor(() => expect(api.land.boundaries.set).toHaveBeenCalledOnce())
    expect(api.land.boundaries.set.mock.calls[0]?.[0].expectedVersion).toBe(2)
  })
})

describe('Add boundary', () => {
  it('starts on the state’s coordinate system, works out the area, and saves the beacons', async () => {
    api.land.boundaries.set.mockResolvedValue({ ...CHECKED, overlaps: [] })
    const { onClose } = renderSheet()
    const sheet = await pasteBeacons()

    await waitFor(() =>
      expect(within(sheet).getByLabelText('Coordinate system')).toHaveValue(MINNA_31),
    )
    expect(within(sheet).getByText('As on most Lagos survey plans')).toBeVisible()
    expect(within(sheet).getAllByRole('textbox', { name: /^Easting/ })).toHaveLength(5)
    expect(
      within(sheet).getByText(
        "4.18 ha worked out from 5 beacons · 4.20 ha, this parcel's size · 0.5% difference · Matches this parcel's size",
      ),
    ).toBeVisible()

    await userEvent.click(within(sheet).getByRole('button', { name: 'Save boundary' }))
    await waitFor(() => expect(api.land.boundaries.set).toHaveBeenCalledOnce())
    expect(api.land.boundaries.set.mock.calls[0]?.[0]).toMatchObject({
      expectedVersion: 0,
      boundary: { coordinateSystemId: MINNA_31, surveyPlanArea: null },
    })
    expect(api.land.boundaries.set.mock.calls[0]?.[0].boundary.beacons).toHaveLength(5)
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('offers to swap easting and northing when that puts the beacons in the state', async () => {
    api.land.boundaries.check.mockResolvedValue({
      ...CHECKED,
      outsideState: true,
      swapSuggested: true,
    })
    renderSheet()
    const sheet = await pasteBeacons()

    expect(
      await within(sheet).findByText(
        "These beacons aren't in Lagos. Check the coordinate system, or whether easting and northing are swapped.",
        {},
        { timeout: 2000 },
      ),
    ).toBeVisible()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Swap easting and northing' }))
    expect(within(sheet).getByRole('textbox', { name: 'Easting, SC/LA 4410' })).toHaveValue(
      '714953.05',
    )
  })

  it('shows a refusal about where the beacons land beside the grid, with Swap when it helps', async () => {
    api.land.boundaries.check.mockRejectedValue(
      new ORPCError('BAD_REQUEST', {
        message:
          "These beacons aren't in Nigeria in Minna / UTM zone 31N. Check the coordinate system, or whether easting and northing are swapped.",
        data: { reason: 'outside_nigeria', swapSuggested: true },
      }),
    )
    renderSheet()
    const sheet = await pasteBeacons()

    expect(
      await within(sheet).findByText(/^These beacons aren't in Nigeria/, {}, { timeout: 2000 }),
    ).toBeVisible()
    expect(within(sheet).getByRole('button', { name: 'Swap easting and northing' })).toBeVisible()
  })

  it('keeps every beacon and works out the area offline, with Save off', async () => {
    net.online = false
    renderSheet()
    const sheet = await pasteBeacons()

    expect(within(sheet).getByText(/^4\.18 ha worked out from 5 beacons/)).toBeVisible()
    expect(within(sheet).getByRole('button', { name: 'Save boundary' })).toBeDisabled()
    expect(
      within(sheet).getByText(
        "You're offline. Your changes are kept; save when you're back online.",
      ),
    ).toBeVisible()
    expect(api.land.boundaries.check).not.toHaveBeenCalled()
  })

  it('keeps what was typed when someone else changed the boundary first', async () => {
    api.land.boundaries.set.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message:
          'Ngozi Adeyemi changed this boundary a moment ago. Check the latest, then save again.',
        data: { reason: 'stale' },
      }),
    )
    api.land.parcels.get.mockResolvedValue(parcelFixture({ boundaryVersion: 2 }))
    renderSheet()
    const sheet = await pasteBeacons()
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save boundary' }))

    expect(await within(sheet).findByText(/^Ngozi Adeyemi changed this boundary/)).toBeVisible()
    expect(within(sheet).getAllByRole('textbox', { name: /^Easting/ })).toHaveLength(5)
  })

  it('puts the cursor on the first problem when saving', async () => {
    renderSheet()
    const sheet = await screen.findByRole('dialog', { name: 'Add boundary' })
    await waitFor(() =>
      expect(within(sheet).getByLabelText('Coordinate system')).toHaveValue(MINNA_31),
    )
    await userEvent.type(
      within(sheet).getByRole('textbox', { name: 'Easting, Beacon 1' }),
      '587580.67',
    )
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save boundary' }))

    await waitFor(() =>
      expect(within(sheet).getByRole('textbox', { name: 'Northing, Beacon 1' })).toHaveFocus(),
    )
    expect(api.land.boundaries.set).not.toHaveBeenCalled()
  })
})
