import { APPROVAL_ACTIONS, type ApprovalRuleRow } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { useRef } from 'react'
import { useDeleteRule } from './use-save-rule'

/**
 * What deleting it does. An action that's refused without a rule (B7's bank details, Paystack)
 * stops instead of going ahead unapproved (coordinator answer 1).
 */
function deleteWords(row: ApprovalRuleRow, label: string): string {
  const meta = APPROVAL_ACTIONS[row.actionKey]
  const rest = 'Requests already waiting keep their steps. Every other owner is emailed.'
  if (meta.whenNoRule === 'refuse') {
    return `Without it, ${meta.doing.toLowerCase()} is refused until another rule covers it. ${rest}`
  }
  return `${label} (${row.whenText.toLowerCase()}, approved by ${row.chain}) won't need this approval for new requests. ${rest}`
}

/** "Delete this rule?" A permanent delete confirms (design-system); Undo still puts it back. */
export function DeleteRuleConfirm({
  row,
  onOpenChange,
  onDeleted,
}: {
  row: ApprovalRuleRow | null
  onOpenChange: (open: boolean) => void
  onDeleted: () => void
}) {
  const remove = useDeleteRule(() => {
    onOpenChange(false)
    onDeleted()
  })
  // Keeps its words while the dialog animates out.
  const last = useRef(row)
  if (row) last.current = row
  const shown = last.current
  const label = shown ? APPROVAL_ACTIONS[shown.actionKey].label : ''
  return (
    <ConfirmDialog
      open={row !== null}
      onOpenChange={onOpenChange}
      title="Delete this rule?"
      confirmLabel="Delete rule"
      destructive
      pending={remove.isPending}
      onConfirm={() => row && remove.mutate(row)}
    >
      {shown ? deleteWords(shown, label) : ''}
    </ConfirmDialog>
  )
}
