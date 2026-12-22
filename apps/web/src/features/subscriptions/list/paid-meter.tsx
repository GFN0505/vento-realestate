/** "33%" over a thin bar in the brand colour; the number is what's read. */
export function PaidMeter({ percent }: { percent: number }) {
  return (
    <span className="flex flex-col gap-1">
      <span className="font-medium text-[13px] tabular-nums">{percent}%</span>
      <span aria-hidden className="h-1 w-16 overflow-hidden rounded-full bg-muted">
        <span className="block h-full rounded-full bg-brand" style={{ width: `${percent}%` }} />
      </span>
    </span>
  )
}
