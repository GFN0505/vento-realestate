import { type Beacon, beaconName, type ParcelBoundary, sideLengths } from '@vento/shared'
import { useMediaQuery } from '@vento/ui/lib/use-media-query'
import { BOUNDARY_COPY, closingSideLine } from '../boundary/boundary-words'

/** Below this the beacons are cards: a table would scroll sideways (UI review). */
const CARDS_QUERY = '(max-width: 639px)'

const grouped = (value: string) => {
  const [whole = '', fraction] = value.split('.')
  const digits = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return fraction === undefined ? digits : `${digits}.${fraction}`
}

/**
 * The beacons as typed (the legal record), read-only: a table, cards on phones. Each row shows the
 * side from the beacon before it; the side that closes the ring has its own line under them.
 */
export function BoundaryBeacons({ beacons }: { beacons: ParcelBoundary['beacons'] }) {
  const cards = useMediaQuery(CARDS_QUERY)
  // sideLengths[i] runs from beacon i to the next; the last closes the ring.
  const sides = sideLengths(beacons as Beacon[])
  const sideTo = (i: number) => (i === 0 ? null : (sides[i - 1] ?? null))
  const last = beacons.length - 1
  const closing = beacons.length >= 3 && sides[last]
  const keyOf = (b: ParcelBoundary['beacons'][number], i: number) =>
    `${i}:${b.easting}:${b.northing}`

  return (
    <section aria-label={BOUNDARY_COPY.beacons} className="flex flex-col gap-2">
      {cards ? (
        <ol className="flex flex-col gap-2">
          {beacons.map((b, i) => (
            <li
              key={keyOf(b, i)}
              className="flex flex-col gap-0.5 rounded-[10px] border px-3 py-2.5 text-[13px] tabular-nums"
            >
              <span className="font-medium">{beaconName(b, i)}</span>
              <span>
                E {grouped(b.easting)} · N {grouped(b.northing)}
              </span>
              {sideTo(i) && (
                <span className="text-muted-foreground text-xs">
                  Side from {beaconName(beacons[i - 1] as Beacon, i - 1)}: {sideTo(i)} m
                </span>
              )}
            </li>
          ))}
        </ol>
      ) : (
        <div className="rounded-[10px] border">
          <table className="w-full text-[13px] tabular-nums">
            <caption className="sr-only">{BOUNDARY_COPY.beacons}</caption>
            <thead>
              <tr className="border-b text-left font-semibold text-[11px] text-muted-foreground uppercase tracking-wide">
                <th scope="col" className="px-3 py-2.5">
                  {BOUNDARY_COPY.beacon}
                </th>
                <th scope="col" className="px-3 py-2.5 text-right">
                  {BOUNDARY_COPY.easting}
                </th>
                <th scope="col" className="px-3 py-2.5 text-right">
                  {BOUNDARY_COPY.northing}
                </th>
                <th scope="col" className="px-3 py-2.5 text-right">
                  {BOUNDARY_COPY.side}
                </th>
              </tr>
            </thead>
            <tbody>
              {beacons.map((b, i) => (
                <tr key={keyOf(b, i)} className="border-b last:border-b-0">
                  <th scope="row" className="whitespace-nowrap px-3 py-2.5 text-left font-medium">
                    {beaconName(b, i)}
                  </th>
                  <td className="px-3 py-2.5 text-right">{grouped(b.easting)}</td>
                  <td className="px-3 py-2.5 text-right">{grouped(b.northing)}</td>
                  <td className="px-3 py-2.5 text-right text-muted-foreground">
                    {sideTo(i) ?? '–'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {closing && (
        <p className="text-muted-foreground text-xs tabular-nums">
          {closingSideLine({
            from: beaconName(beacons[last] as Beacon, last),
            to: beaconName(beacons[0] as Beacon, 0),
            metres: closing,
          })}
        </p>
      )}
    </section>
  )
}
