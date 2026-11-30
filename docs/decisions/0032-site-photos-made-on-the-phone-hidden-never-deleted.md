# 0032 · Site photos: made on the phone, stripped of metadata, hidden but never deleted

- **Date:** 2026-11-30
- **Status:** accepted (owner, 30 Nov 2026: Projects & site slice 2 plan, questions 5, 10 and 14; slice 1 security review). The server side (the `site_photo` purpose, the metadata refusal, hide and restore, links) is built in slice 2 PR 2; the phone's re-encode and EXIF reader in PR 3.

## Context
Site photos often show workers' faces (personal data under the NDPA 2023), and camera files carry
GPS, time, device make, model and sometimes serial numbers. Diaries are evidence in delay claims,
so photos can't simply be deleted. Phones on weak networks can't send 5 MB camera files, and a
diary feed can't download 1,600 px images for thumbnails.

## Decision
- **Made on the phone:** each photo is decoded with `createImageBitmap` (orientation from the
  file), re-encoded to JPEG (long edge 1,600 px, quality 0.8) and a 400 px thumbnail (quality 0.7),
  in a worker where OffscreenCanvas exists. Re-encoding writes no metadata at all.
- **Kept on purpose, outside the file:** before re-encoding, a small hand-written reader takes
  only GPS and DateTimeOriginal (with its offset) from the original. When they're missing (Android
  and iOS often remove location from shared photos), the phone's own location and time when the
  photo was added are used, with the source recorded (`photo | device | none`). "No location"
  photos are saved, never refused.
- **Checked on the server:** file purpose `site_photo` accepts JPEG only, up to 4 MiB, and its
  completion check walks the **whole file** (security review, 30 Nov): header segments by their
  lengths, every scan to its next marker, and the end-of-image marker as the last two bytes. It
  refuses (BAD_REQUEST `file_metadata`) a file with Exif or XMP (APP1), IPTC (APP13), a comment
  (COM) or a multi-picture index (APP2 `MPF`) anywhere, any byte after the end of the image (where
  MPF secondary images and appended data sit), or a file that can't be walked to its end. The walk
  is one linear pass and never throws. So a client that skips the re-encode can't store camera
  metadata. A diary save needs both files of every photo (`thumbFileId` is required).
- **Location of the person:** taken only while the entry form is open and at save, shown on
  screen before saving, never tracked in the background; refusing location permission still saves
  ("Location not available").
- **Precision (security review, 30 Nov):** entry and photo locations are stored to **4 decimal
  places, about 11 m**: enough to place a site, not to follow a person around it. The service
  rounds, and the columns are `numeric(6,4)` / `numeric(7,4)`, so the database rounds anything
  finer that skips the service. The audit trail, which can't be erased, records only "Location
  recorded: Yes/No", never coordinates.
- **Access:** `projects.view` within `projectScope`; 5-minute signed links (decision 0025), one
  audit event per link batch; a hidden photo is never linked, and its time and location are
  returned as empty too.
- **Hide with a reason** (restricts processing): the author within 24 hours, or anyone with
  `projects.delete`, any time; 3–300 characters; Undo; audited. **Restoring** a photo someone
  else hid (or an entry someone else archived) needs `projects.delete`, even on the author's own
  entry, so an author can't overturn a manager's hide; the author restores their own within 24
  hours. The file stays under `kept/`
  (bucket lock). Erasure, when the law requires it, goes through the staff purge path of decision
  0025, which is not built yet.
- **Retention:** set per purpose by legal before `projects.site_diary` leaves `internal`
  (suggested: the project's life plus the limitation period for construction claims; the number is
  for legal to confirm). Nothing is deleted automatically until then.
- **Never in logs:** coordinates, work text, file names and people's names stay out of logs,
  analytics and error reports.

## As built (slice 2 PR 3)
- Compression runs in a module worker where OffscreenCanvas exists and on the page otherwise,
  one photo at a time in the order they were added. A JPEG is decoded straight to 1,600 px
  (`createImageBitmap`'s `resizeWidth`/`resizeHeight`, the size read from its frame header and
  Exif orientation, `photos/jpeg-frame.ts`), and the thumbnail is drawn from that; other files,
  or a browser that returns the wrong shape, are decoded as they are. If the worker crashes
  (`error` or `messageerror`), every waiting photo fails, the worker is replaced, and each photo
  shows **Try again** ("A photo couldn't be prepared. Try again, or remove it."); Save waits until
  it's tried again or removed, so no photo is dropped silently.
  After encoding, a last pass (`photos/jpeg-clean.ts`, the server's walk) removes any APP1,
  APP13, COM or MPF segment and anything after the end of the image, so an encoder that ever
  copies metadata can't turn every photo into "Send without this photo".
- A camera location without an accuracy is saved with `accuracyM: 0` ("not recorded"). A photo
  the browser can't decode (HEIC on most Android browsers) isn't added: "This photo couldn't be
  read. Take it again with the camera, or pick a JPG."
- A photo the server refuses on upload (`file_metadata`, type or size) refuses only that photo;
  the queue offers **Send without this photo**.

## Consequences
- The originals never leave the phone: no full-resolution evidence, an accepted trade for data
  cost and privacy.
- Times and locations are as the phone reported them, and are labelled so.
- The DPIA is updated (site photos, employee location at save) before release.

## Alternatives considered
- Server-side resizing (sharp): a native dependency and a job queue, and the original would still
  cross the network.
- Strip metadata on the server: the full file crosses a weak network first, and the bucket briefly
  holds the metadata.
- Delete instead of hide: breaks the evidence trail and decision 0025's kept-files rule.
