import { useEffect } from 'react'
import { FileDrop } from '@/components/file-drop'
import { useFileUpload } from '@/lib/upload/use-file-upload'

export type EvidenceState = { fileIds: string[]; pending: number; failed: number; dirty: boolean }

/**
 * Evidence for one milestone (optional): photos or PDFs, uploaded as they're dropped, so a
 * save only attaches them. Reports its finished files and what's still going up.
 */
export function MilestoneEvidence({
  onChange,
  disabled,
}: {
  onChange: (state: EvidenceState) => void
  disabled: boolean
}) {
  const uploads = useFileUpload({ purpose: 'milestone_evidence' })
  const fileIds = uploads.done.flatMap((item) => (item.fileId ? [item.fileId] : []))
  const key = fileIds.join(',')
  const { pendingCount, failedCount } = uploads
  const dirty = uploads.items.length > 0
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the ids.
  useEffect(() => {
    onChange({ fileIds, pending: pendingCount, failed: failedCount, dirty })
  }, [key, pendingCount, failedCount, dirty])
  return (
    <FileDrop
      uploads={uploads}
      title="Drop photos or PDFs here"
      takePhoto
      disabled={disabled}
      className="min-h-0"
    />
  )
}
