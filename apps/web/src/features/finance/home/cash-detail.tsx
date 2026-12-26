import { Link } from '@tanstack/react-router'
import { tileLinkText } from '@/features/sales/home/sales-tile-shell'
import { CASH_TILE_COPY, type CashTileWords } from './finance-home-words'

/**
 * Home Cash's detail: "1 account · 3 companies not started", an amber "Posting stopped for …"
 * under it, or with a project picked "Cash is per company." and **Show all projects** (the card
 * then opens nothing, so the link is the only target).
 */
export function CashDetail({ words }: { words: CashTileWords }) {
  return (
    <>
      <span>{words.detail}</span>
      {words.showAllProjects && (
        <>
          {' '}
          <Link
            to="."
            search={(prev: Record<string, unknown>) => ({ ...prev, project: undefined })}
            className={tileLinkText}
          >
            {CASH_TILE_COPY.showAllProjects}
          </Link>
        </>
      )}
      {words.warning && (
        <span className="mt-0.5 block font-medium text-status-amber-fg">{words.warning}</span>
      )}
    </>
  )
}
