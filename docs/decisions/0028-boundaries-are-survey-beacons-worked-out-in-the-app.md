# 0028 · Boundaries are survey beacons; geometry is worked out in the app, not PostGIS

- **Date:** 2026-11-29
- **Status:** accepted (owner, 29 Nov 2026: land slice 3 plan). Amended 30 Nov 2026 (owner): the coordinate systems come from the public EPSG registry; gate G1, a surveyor confirming them first, is dropped (see Amendment).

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
  Production lists and uses only verified rows; the first list is verified against the public
  EPSG registry (Amendment, 30 Nov 2026). A boundary saved against an older version moves to the newest one of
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

## Amendment, 30 Nov 2026 (owner)
- **What changed:** gate G1 is dropped. G1 had a licensed (SURCON-registered) surveyor confirm
  the coordinate systems, their transformations and the state defaults before migration 0027 and
  slice 3's merge. The owner chose the public sources instead.
- **The rule now:** coordinate systems come from the public EPSG registry. Map positions are
  approximate (within about 15 m for Minna-datum plans); the survey plan is the legal record. A
  licensed surveyor can review the list later; corrections are new versions, with no code change.
- **In the data:** 0027 seeds the eight systems with `source` "EPSG registry (epsg.io), checked
  29 Nov 2026", `verified_by` "Public sources (EPSG), owner's decision 30 Nov 2026; not
  surveyor-reviewed" and `verified_at` 2026-11-30, and the Lagos and FCT defaults from that day.
  `verified_by` says honestly what the rows were checked against, so a later review is visible
  as new rows beside them.
- **Why it's safe to do without the gate:** nothing legal depends on the map. The beacons and the
  area (worked out on the grid) are what the survey plan says, whatever the transformation; only
  the map position and the cross-system overlap check use the transformation, and both already
  allow for about 15 m. A wrong parameter is fixed by a new version, as the Decision says.
- **Unchanged:** verified rows only in production, immutable parameters, versions, the platform
  audit event per data migration, and gate G2 (the map provider account and its NDPA basis).
