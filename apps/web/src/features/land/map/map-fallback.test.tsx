import { render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { describe, expect, it } from 'vitest'
import { MapFrame } from './map-fallback'

const frame = (props: { streetMap: 'none' | 'failed' | 'shown'; offline?: boolean }) =>
  render(<MapFrame containerRef={createRef()} label="Map of 4 parcels" {...props} />)

describe('a map’s frame', () => {
  it('is a named region, so it can be found and focused for Leaflet’s keyboard controls', () => {
    frame({ streetMap: 'shown' })
    expect(screen.getByRole('region', { name: 'Map of 4 parcels' })).toBeVisible()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('says quietly when the street map didn’t load, and the boundary still draws', () => {
    frame({ streetMap: 'failed' })
    expect(screen.getByRole('status')).toHaveTextContent(
      "Street map didn't load. The boundary is drawn from the beacons.",
    )
  })

  it('says so differently when no street map is set up at all', () => {
    frame({ streetMap: 'none' })
    expect(screen.getByRole('status')).toHaveTextContent(
      'No street map here. The boundary is drawn from the beacons.',
    )
  })

  it('says the preview needs a connection while offline, and the area is still worked out', () => {
    frame({ streetMap: 'failed', offline: true })
    expect(screen.getByRole('status')).toHaveTextContent(
      'Map preview needs a connection. The area is worked out on your device.',
    )
  })
})
