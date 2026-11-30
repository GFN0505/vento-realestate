# Add a boundary

A parcel's boundary is the beacons from its survey plan: each beacon's number, easting and northing, in the coordinate system the plan uses. Vento Real Estate works out the area from them, checks it against the survey plan, warns you if the land overlaps another of your parcels, and shows the parcel on a map.

**Add or change a boundary**
1. Open the parcel and click the **Boundary** tab.
2. Click **Add boundary** (or **Edit boundary** if it has one). You can also click **⋯** at the top of the parcel.
3. Check the **Coordinate system**. It starts on the one most survey plans in the parcel's state use. If your plan says something else, choose it.
4. Copy the beacon table from Excel or the survey plan's spreadsheet, click **Paste from Excel** and paste it. Or type the beacons in the grid: press Enter to move down, and a table pasted into any cell fills the grid.
5. Type the **Area on survey plan**, in hectares or m².
6. Check the line under the grid, for example "4.18 ha worked out from 5 beacons · 4.20 ha on the survey plan · 0.5% difference · Matches the survey plan".
7. Click **Save boundary**.

The parcel's header shows the boundary's area, and the parcel appears on the **Map** in Land & title.

**Which coordinate system is my survey plan in?**
Look at the plan's title block or the notes beside the beacon table. Lagos plans usually say "Minna Datum, UTM Zone 31" (choose **Minna / UTM zone 31N**); FCT plans usually say zone 32 (**Minna / UTM zone 32N**). Older plans may say "Nigeria West Belt", "Mid Belt" or "East Belt". If you aren't sure, ask the surveyor who drew the plan. A wrong choice usually shows as a warning that the beacons aren't in the parcel's state, or an area far from the plan's.

**If something looks wrong**
- *The area is more than 1% different from the survey plan:* check the beacons you typed and the coordinate system. You can still save.
- *"These beacons aren't in Lagos":* the easting and northing are often swapped. Click **Swap easting and northing**.
- *"The boundary crosses itself":* the beacons are out of order. Put them in the order they go round the land.
- *"Overlaps Victoria Gardens tract by about 0.12 ha":* two of your parcels claim the same land. Click **Open it** to compare both survey plans. You can still save.
- *"May overlap a parcel in a company you can't see":* ask your organization owner to check it.

**Remove a boundary**
In **Edit boundary**, click **Remove boundary** and confirm. The beacons come off the map; the survey plan stays in the vault and the old beacons stay in the parcel's activity.

**See your parcels on the map**
In **Land & title**, click **Map** (on a phone, **Map** at the bottom). Parcels are coloured by where their title stands: titled, in progress, blocking sales (dashed) or not started; on a phone, tap **Key** to see which is which. The map starts on the place where most of your parcels are; a note names any elsewhere, with **Show** to see them all. Click a parcel, or pick it in **Parcel**, to see its size, title stage and any encumbrance, then **Open parcel**. Your search and filters apply to the map too.

**Good to know**
- On a phone the beacons are cards: each beacon's number, then its easting and northing side by side. A line under them gives the side that closes the boundary.
- Coordinate systems come from the public EPSG registry. Map positions are approximate (within about 15 m for Minna-datum plans); the survey plan is the legal record. The area is worked out from the beacons, not from the map.
- A licensed surveyor can review the list of coordinate systems later. A correction is added as a new version; boundaries you've saved keep the version they were saved with.
- Offline, you can still type and paste beacons and see the area. Saving waits until you're back online, and what you typed stays.
- If someone else changed the boundary while you were editing, you'll be told who. Your beacons stay; check theirs, then save again.
- People who can't edit Land & title can see the boundary and the map, but not change them.

Related: *Add a parcel* · *Manage title documents* · *Record and clear an encumbrance*
