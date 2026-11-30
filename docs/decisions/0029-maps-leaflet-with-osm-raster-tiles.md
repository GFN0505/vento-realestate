# 0029 · Maps: Leaflet with OSM-based raster tiles from Stadia Maps, only on land screens

- **Date:** 2026-11-29
- **Status:** accepted (owner, 29 Nov 2026: land slice 3 plan). Gate G2 is still open: the owner opens the provider account (domain authentication for the production origin) and counsel confirms the NDPA sub-processor and transfer basis before `land` leaves `internal`.

## Context
Land & title shows parcels on a map (list view and parcel page). Open question 10 asks for
OpenStreetMap-based tiles from a provider chosen for cost and privacy. Home's first load is at
its 200 KB budget, phones are mid-range on weak networks, and parcel locations are commercially
sensitive for developers.

## Decision
- Leaflet 1.9 (42.7 KB gzipped) in a lazy chunk loaded only by land screens; the bundle check
  forbids it in Home's first load.
- Raster tiles from Stadia Maps (Alidade Smooth and Smooth Dark), requested by the browser
  directly: the provider's terms forbid proxying and server caching. Tile coordinates, the
  viewer's IP and our origin leave. The tile coordinates are the areas being viewed, so with the
  IP they tell the provider roughly where a developer's parcels are and who is looking; that goes
  in the DPA, the privacy notice and the DPIA (gate G2). Tile requests use an element-level
  referrerpolicy of strict-origin (it overrides the page's policy, which stays strict); no parcel
  id, name, beacon or ring is ever sent. Reprojection and overlap checks run on our server.
- The attribution comes from configuration and is rendered as text, never as HTML.
- Tile URLs and attribution come from server configuration, so the provider can be changed
  without a web build; with none configured the map still draws boundaries on a plain grid.
- The provider is a sub-processor named in the customer DPA, the privacy notice and the DPIA,
  which say that viewed areas (tile coordinates) and IP addresses reach it.

## Consequences
- A monthly tile bill from the first paying customer (Starter $20 for 1M tiles).
- A CSP img-src entry wherever a CSP is set.
- Maps fail soft: no tiles, still the boundary; offline, still the beacons and area.
- Changing provider means checking its terms again (proxying, caching, attribution).

## Alternatives considered
- MapLibre GL with vector tiles: smoother, but 303 KB gzipped, more than the whole Home.
- tile.openstreetmap.org: free but no SLA, and its usage policy asks heavy or commercial apps
  to use another provider.
- Self-hosted Protomaps (one PMTiles extract of Nigeria in our bucket): no third party and no
  per-tile cost, but needs a vector renderer and an extract-and-update pipeline we'd run. Revisit
  if tile costs grow or counsel objects to the transfer.
- MapTiler, Thunderforest, CARTO: similar raster offers; Stadia's dark style and price fit best.
- Google Maps: not OSM-based, dearer, stricter terms.
