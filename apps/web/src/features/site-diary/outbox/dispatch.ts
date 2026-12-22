import type { CreateDiaryEntryInput, ReceiveGoodsInput } from '@vento/shared'
import { classifyGoodsError, classifySendError, type SendOutcome } from './classify'
import type { DiaryEntry, GoodsEntry, OutboxEntry, OutboxPhoto } from './types'

// What the sync engine sends for each kind of entry (decision 0031; deliveries since slice 4),
// and how it reads a refusal. The phone-made clientId, who saved it, when, and whether it
// waited travel with both kinds. Photos are uploaded first: both file ids are set by now.

export function diaryInput(entry: DiaryEntry, photos: OutboxPhoto[]): CreateDiaryEntryInput {
  return {
    ...entry.payload,
    clientId: entry.clientId,
    expectedUserId: entry.userId,
    savedOnDeviceAt: entry.savedAt,
    queued: entry.waited,
    photos: photos.map((p) => ({
      position: p.position,
      fileId: p.fileId ?? '',
      thumbFileId: p.thumbFileId ?? '',
      takenAt: p.takenAt,
      timeSource: p.timeSource,
      location: p.location,
      locationSource: p.locationSource,
    })),
  }
}

export function goodsInput(entry: GoodsEntry, photos: OutboxPhoto[]): ReceiveGoodsInput {
  return {
    ...entry.payload,
    clientId: entry.clientId,
    expectedUserId: entry.userId,
    savedOnDeviceAt: entry.savedAt,
    queued: entry.waited,
    photos: photos.map((p) => ({ fileId: p.fileId ?? '', thumbFileId: p.thumbFileId ?? '' })),
  }
}

/** A failed send, by kind; `purchasingOn` (from `me`) words a delivery's NOT_FOUND. */
export function refusalFor(
  entry: OutboxEntry,
  error: unknown,
  purchasingOn: boolean | null,
): SendOutcome {
  return entry.kind === 'diary'
    ? classifySendError(error, entry.label.projectName)
    : classifyGoodsError(error, entry.label, purchasingOn)
}
