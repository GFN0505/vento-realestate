import { describe, expect, it } from 'vitest'
import { largestCluster } from './map-layers'
import { elsewhereLine } from './map-words'

const at = (name: string, lng: number, lat: number, lga = 'Eti-Osa') => ({
  name,
  lga,
  centroid: [lng, lat] as [number, number],
})

describe('the Map view’s first view', () => {
  it('fits the biggest group, and names the parcel that is elsewhere', () => {
    const lagos = [
      at('Plot 22, Folu Ayo', 3.792, 6.468),
      at('Victoria Gardens tract', 3.581, 6.469),
      at('Parkview Block B', 3.387, 6.556),
      at('Admiralty Way plot', 3.47, 6.446),
    ]
    const idu = at('Idu family land', 7.32, 9.045, 'Abuja Municipal')

    const { inside, outside } = largestCluster([...lagos, idu])

    expect(inside.map((f) => f.name)).toEqual(lagos.map((f) => f.name))
    expect(outside).toEqual([idu])
    expect(elsewhereLine(outside)).toBe('Idu family land is in Abuja Municipal')
  })

  it('keeps every parcel when they are all in one place, and counts several elsewhere', () => {
    const near = [at('A', 3.4, 6.4), at('B', 3.6, 6.5), at('C', 3.85, 6.7)]
    expect(largestCluster(near).outside).toEqual([])
    expect(elsewhereLine([at('X', 7, 9), at('Y', 8, 9)])).toBe('2 parcels are elsewhere')
  })
})
