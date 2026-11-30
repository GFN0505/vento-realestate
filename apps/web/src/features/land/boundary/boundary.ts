import './boundary.css'

// The boundary chunk's one entry (plan §7: `boundary` ≤ 20 KB gzipped): Edit boundary, and Add
// parcel's Boundary section. Loaded on intent, never with a page and never on Home (bundle-check
// forbids it). The map preview inside comes from the `land-map` chunk.
export { AddParcelBoundary, type AddParcelBoundaryHandle } from './add-parcel-boundary'
export { BoundarySheet } from './boundary-sheet'
