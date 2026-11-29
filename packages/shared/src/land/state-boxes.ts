import type { NigerianState } from '../common/nigeria'

// Each state's bounding box, for one check only: beacons that land outside their parcel's state
// are probably swapped or in the wrong coordinate system (slice 3). Geography as a warning aid,
// not a statutory rule and not a legal boundary, so a constant is fine (nigeria-compliance).
//
// Source: OpenStreetMap, the boundingbox of each state's administrative boundary relation (ids
// below) as returned by the Nominatim search API on 29 Nov 2026. © OpenStreetMap contributors,
// available under the Open Database Licence (ODbL). Rounded to 4 dp; STATE_BOX_PADDING widens
// each box when it's used, so a parcel on a state line never reads as outside it.

export type LngLatBox = { minLng: number; minLat: number; maxLng: number; maxLat: number }

/** About 5.5 km: bbox rounding, and the map's own error (about 15 m) is far below it. */
export const STATE_BOX_PADDING = 0.05

export const STATE_BOXES: Readonly<Record<NigerianState, LngLatBox>> = {
  Abia: { minLng: 7.1404, minLat: 4.823, maxLng: 7.9875, maxLat: 6.0421 }, // relation/3713501
  Adamawa: { minLng: 11.3415, minLat: 7.3543, maxLng: 13.7296, maxLat: 10.9495 }, // relation/3720358
  'Akwa Ibom': { minLng: 7.4603, minLat: 4.4616, maxLng: 8.3506, maxLat: 5.5194 }, // relation/3715359
  Anambra: { minLng: 6.634, minLat: 5.7218, maxLng: 7.3391, maxLat: 6.802 }, // relation/3715505
  Bauchi: { minLng: 8.7492, minLat: 9.4982, maxLng: 11.0233, maxLat: 12.5214 }, // relation/3722233
  Bayelsa: { minLng: 5.3683, minLat: 4.2651, maxLng: 6.6072, maxLat: 5.3806 }, // relation/3715844
  Benue: { minLng: 7.5305, minLat: 6.4416, maxLng: 9.8886, maxLat: 8.1582 }, // relation/3716076
  Borno: { minLng: 11.5293, minLat: 10.0222, maxLng: 14.678, maxLat: 13.7214 }, // relation/3721167
  'Cross River': { minLng: 7.8409, minLat: 4.6744, maxLng: 9.4744, maxLat: 6.8964 }, // relation/3716250
  Delta: { minLng: 4.9768, minLat: 5.0112, maxLng: 6.7674, maxLat: 6.5012 }, // relation/3716950
  Ebonyi: { minLng: 7.5381, minLat: 5.6848, maxLng: 8.4548, maxLat: 6.7945 }, // relation/3717071
  Edo: { minLng: 5.0085, minLat: 5.7464, maxLng: 6.7158, maxLat: 7.5914 }, // relation/3717119
  Ekiti: { minLng: 4.8639, minLat: 7.2832, maxLng: 5.7916, maxLat: 8.1112 }, // relation/3717154
  Enugu: { minLng: 6.9317, minLat: 5.9246, maxLng: 7.9034, maxLat: 7.1037 }, // relation/3717212
  FCT: { minLng: 6.7785, minLat: 8.4575, maxLng: 7.7241, maxLat: 9.4087 }, // relation/3717259
  Gombe: { minLng: 10.4731, minLat: 9.5445, maxLng: 11.8579, maxLat: 11.3125 }, // relation/3720422
  Imo: { minLng: 6.6391, minLat: 5.1946, maxLng: 7.4323, maxLat: 5.9389 }, // relation/3717825
  Jigawa: { minLng: 8.1278, minLat: 10.9422, maxLng: 10.6021, maxLat: 13.0276 }, // relation/3703236
  Kaduna: { minLng: 6.0865, minLat: 9.0006, maxLng: 8.8235, maxLat: 11.5238 }, // relation/3709353
  Kano: { minLng: 7.6752, minLat: 10.5434, maxLng: 9.3603, maxLat: 12.6046 }, // relation/3710302
  Katsina: { minLng: 6.852, minLat: 11.1288, maxLng: 9.0473, maxLat: 13.3423 }, // relation/3711481
  Kebbi: { minLng: 3.4763, minLat: 10.1002, maxLng: 6.1636, maxLat: 13.2451 }, // relation/3707933
  Kogi: { minLng: 5.3215, minLat: 6.5324, maxLng: 7.8663, maxLat: 8.7388 }, // relation/3717971
  Kwara: { minLng: 2.7293, minLat: 8.0077, maxLng: 6.2085, maxLat: 10.1683 }, // relation/3718090
  Lagos: { minLng: 2.706, minLat: 6.3667, maxLng: 4.3509, maxLat: 6.6968 }, // relation/3718182
  Nasarawa: { minLng: 6.9346, minLat: 7.7662, maxLng: 9.6228, maxLat: 9.3293 }, // relation/3720495
  Niger: { minLng: 3.5766, minLat: 8.183, maxLng: 7.3786, maxLat: 11.3733 }, // relation/3718384
  Ogun: { minLng: 2.6905, minLat: 6.2763, maxLng: 4.6096, maxLat: 7.9529 }, // relation/3718463
  Ondo: { minLng: 4.3761, minLat: 5.8874, maxLng: 6.0042, maxLat: 7.7502 }, // relation/3718605
  Osun: { minLng: 4.0529, minLat: 6.9807, maxLng: 5.0576, maxLat: 8.0955 }, // relation/3718720
  Oyo: { minLng: 2.6769, minLat: 7.0801, maxLng: 4.569, maxLat: 9.1883 }, // relation/3720554
  Plateau: { minLng: 8.5536, minLat: 8.3673, maxLng: 10.64, maxLat: 10.3839 }, // relation/3720611
  Rivers: { minLng: 6.3984, minLat: 4.308, maxLng: 7.6041, maxLat: 5.7303 }, // relation/3720743
  Sokoto: { minLng: 4.1408, minLat: 11.5303, maxLng: 6.8201, maxLat: 13.8856 }, // relation/3707368
  Taraba: { minLng: 9.1157, minLat: 6.5, maxLng: 11.9041, maxLat: 9.6185 }, // relation/3720850
  Yobe: { minLng: 9.6748, minLat: 10.5676, maxLng: 12.5039, maxLat: 13.3806 }, // relation/3698564
  Zamfara: { minLng: 4.8607, minLat: 10.8634, maxLng: 7.2466, maxLat: 13.1825 }, // relation/3706956
}

/** 4 dp, as the boxes are written (and without float noise like 6.7467999…). */
const dp4 = (v: number): number => Math.round(v * 1e4) / 1e4

/** The state's box, padded. */
export function paddedStateBox(state: NigerianState): LngLatBox {
  const b = STATE_BOXES[state]
  return {
    minLng: dp4(b.minLng - STATE_BOX_PADDING),
    minLat: dp4(b.minLat - STATE_BOX_PADDING),
    maxLng: dp4(b.maxLng + STATE_BOX_PADDING),
    maxLat: dp4(b.maxLat + STATE_BOX_PADDING),
  }
}
