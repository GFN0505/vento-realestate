# 0028 · Boundaries are survey beacons; geometry is worked out in the app, not PostGIS

- **Date:** 2026-11-29
- **Status:** accepted (owner, 29 Nov 2026: land slice 3 plan). A licensed surveyor confirms the coordinate systems before any customer data uses them (gate G1).

## Context
Land & title slice 3 records a parcel's boundary from its survey plan, works out its area,
shows it on a web map and warns when it overlaps another parcel. Survey plans give eastings and
northings in one of several Nigerian coordinate systems (Minna datum UTM zones and the Nigeria
West, Mid and East Belts); the beacons are the legal boundary. An organization has tens to a few
hundred parcels. Local and CI Postgres has no PostGIS, and the production host isn't chosen.
Projects and estate layouts may draw on this later.

## Decision
- Store the beacons as typed (label, easting, northing as decimal strings) with the exact
  coordinate system version they're in. Area is the shoelace on those grid coordinates, in a
  decimal library, which is how the survey plan states it.
- Derive and store, never edit: the area, a WGS 84 ring (7 dp), its bbox and centroid, computed
  on the server with proj4 at save. The ring is for the map and overlap prefiltering only.
- Coordinate systems and the default per state are platform configuration (decision 0015):
  versioned rows with the full proj4 definition including the chosen datum transformation, a
  source and who verified it; parameters never change in place, a correction is a new version.
  A licensed surveyor confirms them before any customer data uses them, and production lists and
  uses only verified rows. A boundary saved against an older version moves to the newest one of
  its code (same survey grid).
- Overlaps are found in the app: a bbox intersection in SQL within the organization (at most 100
  candidates), then polygon clipping (polyclip-ts) of each, on grid coordinates when both parcels
  share a system; a clipping failure degrades to "may overlap", never an error. Parcels the
  viewer can't see are reported only as one "may overlap a hidden parcel" flag, and probes are
  capped at parcel size and rate-limited, so beacons can't locate them.
- No PostGIS. If a later module needs spatial queries at scale, a geometry column can be
  backfilled from the stored WGS 84 rings without changing the record.

## Consequences
- No database extension to install, provision or upgrade locally, in CI or on the host.
- Accuracy on the map is the transformation's (about 15 m with Minna to WGS 84 (2)); the page
  says so, and the area never depends on it.
- Correcting a coordinate system's parameters means a new version and re-pointing boundaries
  by command; nothing moves silently.
- Every overlap check costs one indexed query plus clipping in the API; fine at hundreds of
  parcels per organization, revisit at tens of thousands.

## Alternatives considered
- PostGIS (geometry columns, ST_Transform, ST_Intersects, GiST): proven, but an extension on
  every database, image and host for a few hundred polygons per organization, and its datum
  shifts are the same parameters we'd configure anyway.
- Beacons as rows in their own table: more constraints per field, but every edit replaces them
  all, and the history is in the audit trail either way.
- Reprojection in the browser: puts 47 KB of proj4 on phones and still needs the server to
  check overlaps.
- Coordinate systems as code constants: every correction a code release, with no record of who
  verified what (against decision 0005's spirit).
