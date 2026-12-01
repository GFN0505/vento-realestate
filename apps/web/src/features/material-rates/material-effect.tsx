import { Link } from '@tanstack/react-router'
import type { MaterialDetail } from '@vento/shared'
import { effectWords } from './rates-words'

/**
 * *Effect on projects* (board MaterialRates): each open project in the viewer's view that uses
 * the material, and what its BoQ quantity would cost at today's price. Never applied.
 */
export function MaterialEffect({ effect }: { effect: MaterialDetail['effect'] }) {
  return (
    <section aria-label="Effect on projects" className="flex flex-col gap-2">
      <h3 className="font-heading font-semibold text-base">Effect on projects</h3>
      {effect.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No open project in your view has it in its BoQ.
        </p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {effect.map((e) => (
            <li
              key={e.projectId}
              className="flex flex-col gap-0.5 px-3 py-2.5 text-sm sm:flex-row sm:justify-between sm:gap-3"
            >
              <Link
                to="/projects/$projectId"
                params={{ projectId: e.projectId }}
                search={{ tab: 'boq' }}
                className="min-w-0 truncate rounded-sm font-medium outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
              >
                {e.projectName}
              </Link>
              <span className="font-semibold tabular-nums">{effectWords(e)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-muted-foreground text-xs">Shown only: a new price never changes a BoQ.</p>
    </section>
  )
}
