import { Link } from '@tanstack/react-router'
import type { ProjectsHome } from '@vento/shared'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { compactNaira, naira } from '../costs/money-words'
import { type Figure, ProjectsStatTile, type TileProps } from './home-tile'
import { posInApprovalDetail } from './procurement-home-words'
import { PROJECTS_HOME_COPY } from './projects-home-words'

const link =
  'relative z-10 rounded-sm font-semibold text-link outline-hidden underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-block max-md:py-2'

function posInApproval(canDraft: boolean) {
  return (home: ProjectsHome): Figure | null | 'unavailable' => {
    const buying = home.pm?.procurement
    if (buying === null) return 'unavailable'
    if (!buying || !home.hasProjects) return null
    const a = buying.inApproval
    if (a.count === 0 || !a.focus) {
      return {
        value: '0',
        still: true,
        detail: (
          <span className="flex flex-col items-start">
            {PROJECTS_HOME_COPY.nothingWaiting}
            {canDraft && (
              <Link to="/purchase-orders/$poId" params={{ poId: 'new' }} className={link}>
                {PROJECTS_HOME_COPY.newPo}
              </Link>
            )}
          </span>
        ),
      }
    }
    return {
      // "₦21.1m", with the full figure for screen readers and on hover.
      value: (
        <span title={naira(a.total)}>
          {compactNaira(a.total)}
          <span className="sr-only"> ({naira(a.total)})</span>
        </span>
      ),
      detail: <span className="block truncate">{posInApprovalDetail(a)}</span>,
      po: a.focus.poId,
    }
  }
}

/**
 * POs in approval (spec "Role homes", PM tile 3; plan §8): the total waiting ("₦21.1m") and
 * who has the oldest ("PO-0007 with Olumide Bankole"); none: "Nothing waiting" with **New
 * purchase order** for those who draft. Without purchasing it stays the placeholder.
 */
export function PosTile(props: TileProps) {
  const canDraft = can(useEffectiveAccess().permissions, 'projects', 'create')
  return <ProjectsStatTile {...props} view="pm" figure={posInApproval(canDraft)} />
}
