-- Coordinate systems seed (land slice 3, plan §3 "0027", decision 0028). Data only.
--
-- The eight systems and the Lagos and FCT defaults, from the public EPSG registry. Gate G1 (a
-- surveyor confirming the list first) was dropped by the owner on 30 Nov 2026: map positions are
-- approximate (within about 15 m for Minna-datum plans) and the survey plan is the legal record. A
-- surveyor can review the list later; a correction is a new version, with no code change.
--
-- Drafts: local and e2e databases may already hold version 1 of these codes, unverified, from the
-- dev seed (seedDraftCoordinateSystems, before this migration existed). Each such code gets the
-- next version, verified, and its drafts stop being offered. A draft whose parameters differ from
-- these, or a code already verified by someone else, stops the migration: nothing is guessed. With
-- no drafts (production), each code is version 1.
--
-- Safe to run again: a code this migration already verified, and a default it already opened,
-- are left alone, and the platform audit event is written only when something changed.
DO $$
DECLARE
  src constant text := 'EPSG registry (epsg.io), checked 29 Nov 2026';
  ref constant text := 'Public sources (EPSG), owner''s decision 30 Nov 2026; not surveyor-reviewed';
  decided constant date := '2026-11-30';
  s record;
  d record;
  latest coordinate_systems%ROWTYPE;
  open_default coordinate_system_defaults%ROWTYPE;
  next_version int;
  has_open boolean;
  starts date;
  added jsonb := '[]';
  withdrawn jsonb := '[]';
  opened jsonb := '[]';
  closed jsonb := '[]';
BEGIN
  -- One run at a time: the checks below read, then write.
  LOCK TABLE coordinate_systems, coordinate_system_defaults IN SHARE ROW EXCLUSIVE MODE;

  FOR s IN
    SELECT * FROM (VALUES
      ('minna_utm_31n', 'Minna / UTM zone 31N', 26331,
        '+proj=utm +zone=31 +a=6378249.145 +rf=293.465 +towgs84=-92,-93,122,0,0,0,0 +units=m +no_defs',
        'Minna to WGS 84 (2), EPSG:1168', 15.00, 2.5, 3.5, 6.0, 14.5, 'As on most Lagos survey plans'),
      ('minna_utm_32n', 'Minna / UTM zone 32N', 26332,
        '+proj=utm +zone=32 +a=6378249.145 +rf=293.465 +towgs84=-92,-93,122,0,0,0,0 +units=m +no_defs',
        'Minna to WGS 84 (2), EPSG:1168', 15.00, 6.0, 3.5, 12.0, 14.5, NULL),
      ('minna_west_belt', 'Minna / Nigeria West Belt', 26391,
        '+proj=tmerc +lat_0=4 +lon_0=4.5 +k=0.99975 +x_0=230738.26 +y_0=0 +a=6378249.145 +rf=293.465 +towgs84=-92,-93,122,0,0,0,0 +units=m +no_defs',
        'Minna to WGS 84 (2), EPSG:1168', 15.00, 2.5, 3.5, 6.5, 14.5, NULL),
      ('minna_mid_belt', 'Minna / Nigeria Mid Belt', 26392,
        '+proj=tmerc +lat_0=4 +lon_0=8.5 +k=0.99975 +x_0=670553.98 +y_0=0 +a=6378249.145 +rf=293.465 +towgs84=-92,-93,122,0,0,0,0 +units=m +no_defs',
        'Minna to WGS 84 (2), EPSG:1168', 15.00, 6.5, 3.5, 10.5, 14.5, NULL),
      ('minna_east_belt', 'Minna / Nigeria East Belt', 26393,
        '+proj=tmerc +lat_0=4 +lon_0=12.5 +k=0.99975 +x_0=1110369.7 +y_0=0 +a=6378249.145 +rf=293.465 +towgs84=-92,-93,122,0,0,0,0 +units=m +no_defs',
        'Minna to WGS 84 (2), EPSG:1168', 15.00, 10.5, 3.5, 15.0, 14.5, NULL),
      ('wgs84_utm_31n', 'WGS 84 / UTM zone 31N', 32631,
        '+proj=utm +zone=31 +datum=WGS84 +units=m +no_defs',
        'None needed (already WGS 84)', 0.00, 2.5, 3.5, 6.0, 14.5, NULL),
      ('wgs84_utm_32n', 'WGS 84 / UTM zone 32N', 32632,
        '+proj=utm +zone=32 +datum=WGS84 +units=m +no_defs',
        'None needed (already WGS 84)', 0.00, 6.0, 3.5, 12.0, 14.5, NULL),
      ('wgs84_utm_33n', 'WGS 84 / UTM zone 33N', 32633,
        '+proj=utm +zone=33 +datum=WGS84 +units=m +no_defs',
        'None needed (already WGS 84)', 0.00, 12.0, 3.5, 15.0, 14.5, NULL)
    ) AS v(code, label, epsg, proj4, transformation, accuracy_m,
           use_min_lng, use_min_lat, use_max_lng, use_max_lat, note)
  LOOP
    IF EXISTS (SELECT 1 FROM coordinate_systems c WHERE c.code = s.code AND c.verified_by = ref) THEN
      CONTINUE;
    END IF;

    IF EXISTS (SELECT 1 FROM coordinate_systems c WHERE c.code = s.code AND c.verified_by IS NOT NULL) THEN
      RAISE EXCEPTION '0027: coordinate system % already has a verified version; expected none, or drafts only', s.code;
    END IF;

    -- Every draft of the code must carry exactly these parameters: the new version replaces them
    -- for new boundaries, and existing boundaries keep pointing at the draft they were set with.
    IF EXISTS (
      SELECT 1 FROM coordinate_systems c
      WHERE c.code = s.code
        AND (c.epsg, c.proj4, c.transformation, c.accuracy_m,
             c.use_min_lng, c.use_min_lat, c.use_max_lng, c.use_max_lat)
          IS DISTINCT FROM
            (s.epsg::int, s.proj4::text, s.transformation::text, s.accuracy_m::numeric,
             s.use_min_lng::numeric, s.use_min_lat::numeric, s.use_max_lng::numeric, s.use_max_lat::numeric)
    ) THEN
      RAISE EXCEPTION '0027: a draft of coordinate system % has parameters this migration did not expect; check it by hand', s.code;
    END IF;

    SELECT * INTO latest FROM coordinate_systems c WHERE c.code = s.code ORDER BY c.version DESC LIMIT 1;
    next_version := CASE WHEN FOUND THEN latest.version + 1 ELSE 1 END;

    WITH w AS (
      UPDATE coordinate_systems SET offered = false, updated_at = now()
      WHERE code = s.code AND verified_by IS NULL AND offered
      RETURNING code, version
    )
    SELECT withdrawn || coalesce(jsonb_agg(jsonb_build_object('code', w.code, 'version', w.version)), '[]')
    INTO withdrawn FROM w;

    INSERT INTO coordinate_systems (code, version, label, epsg, proj4, transformation, accuracy_m,
      use_min_lng, use_min_lat, use_max_lng, use_max_lat, note, source, verified_by, verified_at, offered)
    VALUES (s.code, next_version, s.label, s.epsg, s.proj4, s.transformation, s.accuracy_m,
      s.use_min_lng, s.use_min_lat, s.use_max_lng, s.use_max_lat, s.note, src, ref, decided, true);

    added := added || jsonb_build_object('code', s.code, 'version', next_version, 'epsg', s.epsg);
  END LOOP;

  FOR d IN SELECT * FROM (VALUES ('Lagos', 'minna_utm_31n'), ('FCT', 'minna_utm_32n')) AS v(state, code)
  LOOP
    SELECT * INTO open_default FROM coordinate_system_defaults c
    WHERE c.state = d.state AND c.effective_to IS NULL;
    has_open := FOUND;

    IF has_open AND open_default.source = src AND open_default.coordinate_system_code = d.code THEN
      CONTINUE;
    END IF;

    -- With no default to close (production) the default starts on the decision's date. Closing a
    -- draft can't be backdated (0026), so on a database migrated later it starts today instead.
    starts := CASE WHEN has_open THEN greatest(decided, current_date) ELSE decided END;

    IF EXISTS (SELECT 1 FROM coordinate_system_defaults c WHERE c.state = d.state AND c.effective_from >= starts) THEN
      RAISE EXCEPTION '0027: % has a coordinate system default starting on or after %; check it by hand', d.state, starts;
    END IF;

    IF has_open THEN
      IF open_default.verified_at IS NOT NULL THEN
        RAISE EXCEPTION '0027: % already has a verified default (%); expected none, or a draft', d.state, open_default.coordinate_system_code;
      END IF;
      UPDATE coordinate_system_defaults SET effective_to = starts, updated_at = now()
      WHERE id = open_default.id;
      closed := closed || jsonb_build_object('state', d.state, 'code', open_default.coordinate_system_code,
        'effectiveFrom', open_default.effective_from, 'effectiveTo', starts);
    END IF;

    INSERT INTO coordinate_system_defaults (state, coordinate_system_code, effective_from, source, verified_at)
    VALUES (d.state, d.code, starts, src, decided);

    opened := opened || jsonb_build_object('state', d.state, 'code', d.code, 'effectiveFrom', starts);
  END LOOP;

  -- Every data migration touching the geo platform tables leaves one platform event (plan §3).
  IF jsonb_array_length(added) > 0 OR jsonb_array_length(opened) > 0 THEN
    INSERT INTO platform_audit_events (actor_user_id, actor_name, operator, action, target_type,
      target_key, before, after, reason, channel, metadata)
    VALUES (NULL, 'Vento Real Estate (setup)', 'migration 0027_coordinate_systems_seed',
      'coordinate_systems.seeded', 'coordinate_systems', NULL,
      CASE WHEN jsonb_array_length(withdrawn) > 0 OR jsonb_array_length(closed) > 0
        THEN jsonb_build_object('withdrawnDrafts', withdrawn, 'closedDefaults', closed) END,
      jsonb_build_object('systems', added, 'defaults', opened),
      'Coordinate systems come from the public EPSG registry (owner''s decision, 30 Nov 2026); not surveyor-reviewed',
      'command',
      jsonb_build_object('source', src, 'verifiedBy', ref, 'verifiedAt', decided,
        'done', 'Seeded ' || jsonb_array_length(added) || ' coordinate systems and '
          || jsonb_array_length(opened) || ' state defaults from the EPSG registry.'));
  END IF;
END;
$$;
