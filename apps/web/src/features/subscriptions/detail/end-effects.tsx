import { CircleDotIcon } from 'lucide-react'
import { END_COPY } from './ending-words'

/**
 * *What happens* (board CancelSubscription's "Unit after termination", plan §6): the server's
 * lines in order, e.g. "C-09 becomes available at today's list price, ₦121,000,000.00.",
 * "The allocation and its letter are withdrawn.", "Unpaid instalments stop.".
 */
export function EndEffects({ id, effects }: { id: string; effects: readonly string[] }) {
  if (effects.length === 0) return null
  return (
    <section aria-labelledby={`${id}-effects`} className="flex flex-col gap-2">
      <h3 id={`${id}-effects`} className="font-heading font-semibold text-[15px]">
        {END_COPY.effects}
      </h3>
      <ul className="flex flex-col gap-1.5 text-[13px]">
        {effects.map((line) => (
          <li key={line} className="flex items-start gap-2">
            <CircleDotIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            <span className="text-pretty">{line}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
