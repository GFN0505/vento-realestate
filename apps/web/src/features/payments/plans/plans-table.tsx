import type { PlanTemplateRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import type { ReactNode } from 'react'
import {
  changeText,
  depositText,
  inUseText,
  monthsText,
  PLANS_COPY,
  projectsText,
} from './plans-words'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-[11px] text-muted-foreground uppercase tracking-[0.04em] first:pl-5'
const td = 'h-[60px] px-3 align-middle first:pl-5'
const INTERACTIVE = 'button, a, input, [role="menuitem"]'

type Props = {
  rows: readonly PlanTemplateRow[]
  /** Opens the plan's sheet; null when the viewer can't change plans or it's retired. */
  onOpen: ((plan: PlanTemplateRow) => void) | null
  menu: (plan: PlanTemplateRow) => ReactNode
}

function Name({ plan, onOpen }: { plan: PlanTemplateRow; onOpen: Props['onOpen'] }) {
  const open = onOpen && plan.retiredAt === null ? onOpen : null
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      {open ? (
        <button
          type="button"
          data-plan-row={plan.id}
          onClick={() => open(plan)}
          className="min-w-0 rounded-sm text-left font-semibold [overflow-wrap:anywhere] outline-hidden hover:underline hover:underline-offset-4 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {plan.name}
        </button>
      ) : (
        <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{plan.name}</span>
      )}
      {plan.isDefault && <StatusBadge tone="blue">{PLANS_COPY.default}</StatusBadge>}
    </span>
  )
}

/**
 * Payment plans (board PlanTemplates, with the spec's columns): up to 20 live plans, A–Z. A row
 * opens the plan's sheet for those who may change it; the name is its keyboard target.
 */
export function PlansTable({ rows, onOpen, menu }: Props) {
  return (
    <div className="overflow-hidden rounded-[10px] border bg-card">
      <table className="w-full table-fixed text-[13px]">
        <caption className="sr-only">{PLANS_COPY.title}</caption>
        <colgroup>
          <col className="w-[30%]" />
          <col className="w-[10%]" />
          <col className="w-[15%]" />
          <col className="w-[13%]" />
          <col />
          <col className="w-[9%]" />
          <col className="w-12" />
        </colgroup>
        <thead className="border-b bg-muted/40">
          <tr>
            {PLANS_COPY.columns.map((c, i) => (
              <th key={c} scope="col" className={i === 5 ? `${th} text-right` : th}>
                {c}
              </th>
            ))}
            <th scope="col" className={th}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((plan) => (
            <tr
              key={plan.id}
              onClick={(event) => {
                const target = event.target as Element
                if (!onOpen || plan.retiredAt || target.closest(INTERACTIVE)) return
                onOpen(plan)
              }}
              className={
                onOpen && !plan.retiredAt
                  ? 'cursor-pointer transition-colors hover:bg-muted/50'
                  : undefined
              }
            >
              <td className={td}>
                <Name plan={plan} onOpen={onOpen} />
              </td>
              <td className={`${td} tabular-nums`}>{depositText(plan)}</td>
              <td className={td}>{monthsText(plan)}</td>
              <td className={`${td} tabular-nums`}>{changeText(plan)}</td>
              <td className={`${td} truncate text-muted-foreground`} title={projectsText(plan)}>
                {projectsText(plan)}
              </td>
              <td className={`${td} text-right tabular-nums`}>{plan.inUse}</td>
              <td className="px-2 text-right align-middle">{menu(plan)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Phones and narrow columns: one card per plan, the facts on two quiet lines. */
export function PlansCards({ rows, onOpen, menu }: Props) {
  return (
    <ul className="flex flex-col gap-2">
      {rows.map((plan) => (
        <li
          key={plan.id}
          className="flex items-start gap-2 rounded-[10px] border bg-card py-3 pr-2 pl-4"
        >
          <div className="flex min-w-0 flex-1 flex-col gap-1 py-1 text-[13px]">
            <Name plan={plan} onOpen={onOpen} />
            <p className="text-muted-foreground tabular-nums">
              {depositText(plan)} deposit · {monthsText(plan)} · {changeText(plan)}
            </p>
            <p className="truncate text-muted-foreground">
              {projectsText(plan)} · {inUseText(plan.inUse)}
            </p>
          </div>
          {menu(plan)}
        </li>
      ))}
    </ul>
  )
}
