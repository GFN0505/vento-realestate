import type { ParcelDetail } from '@vento/shared'
import { UploadIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { updateStageLabel } from './detail-words'
import type { ParcelAbilities } from './parcel-abilities'

/** Phones: the actions sit above the tabs and the home indicator (board ParcelDetailMobile). */
export function ParcelPhoneActions({
  parcel,
  abilities,
  onUpload,
  onUpdateStage,
}: {
  parcel: ParcelDetail
  abilities: ParcelAbilities
  onUpload: () => void
  onUpdateStage: () => void
}) {
  const current = parcel.currentStage
  if (!abilities.upload && !(abilities.updateStage && current)) return null
  return (
    <div className="fixed inset-x-0 bottom-(--tabbar-height) z-30 flex gap-2 px-4 pb-2 md:hidden">
      {abilities.upload && (
        <Button variant="outline" onClick={onUpload} className="h-11 flex-1 shadow-lg">
          <UploadIcon aria-hidden />
          Upload document
        </Button>
      )}
      {abilities.updateStage && current && (
        <Button onClick={onUpdateStage} className="h-11 flex-1 shadow-lg">
          {updateStageLabel(current)}
        </Button>
      )}
    </div>
  )
}
