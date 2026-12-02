import {
  type AddBoqItemInput,
  BOQ_APPROVAL_SUBJECT,
  type BoqItemRow,
  type BoqPreviewSubject,
  Decimal,
  editMovesMoney,
  lineAmount,
  movedByEdit,
  type ProjectDetail,
  toMoneyString,
  type UpdateBoqItemInput,
} from '@vento/shared'
import { addSummary, type ChangeSummary, editSummary, removeSummary } from './budget-change-words'

/*
 * Which item changes move money (decision 0038), and what the *Send for approval* sheet says
 * about them. Wording-only edits (description, specification, material, area, item ref, bill
 * section) have no gate and save at once; a new unit is a different amount of work, so it waits.
 */

export type ItemGate = {
  subject: BoqPreviewSubject
  /** The money it moves: the request's amount. */
  amount: string
  summary: ChangeSummary
  /** Ask `approvals.preview` first: the original budget is kept, as far as the page knows. */
  preview: boolean
}

const kept = (project: ProjectDetail) => Boolean(project.costs?.baselinedAt)
const phaseOf = (project: ProjectDetail, id: string) =>
  project.phases.find((p) => p.id === id)?.phase

/** The project's budget before and after, when the page has it. */
function budget(project: ProjectDetail, delta: string) {
  const now = project.costs?.budget
  return now ? { now, after: toMoneyString(new Decimal(now).plus(delta)) } : null
}

export function addGate(project: ProjectDetail, input: AddBoqItemInput): ItemGate {
  const amount = lineAmount(input.quantity, input.rate)
  return {
    subject: { type: 'project', id: project.id },
    amount,
    preview: kept(project),
    summary: addSummary(
      input.description,
      phaseOf(project, input.phaseId),
      { quantity: input.quantity, unit: input.unit, rate: input.rate, amount },
      budget(project, amount),
    ),
  }
}

/** null for a wording-only edit: it runs at once. A unit change waits, like quantity and rate. */
export function editGate(
  project: ProjectDetail,
  item: BoqItemRow,
  input: UpdateBoqItemInput,
): ItemGate | null {
  const before = {
    quantity: item.quantity,
    rate: item.rate,
    phaseId: item.phaseId,
    unit: item.unit,
  }
  if (!editMovesMoney(before, input)) return null
  const quantity = input.quantity ?? item.quantity
  const rate = input.rate ?? item.rate
  const phaseId = input.phaseId ?? item.phaseId
  const amount = lineAmount(quantity, rate)
  return {
    subject: { type: BOQ_APPROVAL_SUBJECT.item, id: item.id },
    amount: movedByEdit({ amount: item.amount, phaseId: item.phaseId }, { amount, phaseId }),
    preview: kept(project),
    summary: editSummary(
      item,
      {
        quantity,
        rate,
        amount,
        unit: input.unit ?? item.unit,
        phase: phaseOf(project, phaseId),
        before: phaseOf(project, item.phaseId),
      },
      budget(project, new Decimal(amount).minus(item.amount).toString()),
    ),
  }
}

export function removeGate(project: ProjectDetail, item: BoqItemRow): ItemGate {
  return {
    subject: { type: BOQ_APPROVAL_SUBJECT.item, id: item.id },
    amount: item.amount,
    preview: kept(project),
    summary: removeSummary(
      item,
      phaseOf(project, item.phaseId),
      budget(project, new Decimal(item.amount).negated().toString()),
    ),
  }
}
