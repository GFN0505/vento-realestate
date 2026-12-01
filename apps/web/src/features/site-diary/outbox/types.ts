import type { CreateDiaryEntryInput, DiarySetup, Me } from '@vento/shared'
import type { PreparedPhoto } from '../photos/prepare'

/** Whose outbox: every read and write is keyed by both (decision 0031). */
export type Owner = { userId: string; organizationId: string }

/** What the entry form hands over: the create request without what the outbox adds itself. */
export type EntryPayload = Omit<
  CreateDiaryEntryInput,
  'clientId' | 'expectedUserId' | 'queued' | 'savedOnDeviceAt' | 'photos'
>

/**
 * `waiting`: to send (now or after `nextAttemptAt`); `sending`: a runner has it; `paused`: the
 * session ended, it waits for the same person to sign in; `refused`: the server said no, kept
 * with the reason until the person removes it, sends it without a refused photo, or 7 days pass.
 * Any entry older than the server's 30-day limit is deleted (decision 0031).
 */
export type EntryStatus = 'waiting' | 'sending' | 'paused' | 'refused'

export type Refusal = {
  message: string
  /** `photo`: a photo was refused ("Send without this photo"); else the server's reason. */
  reason: string
  /** When it was refused (ISO): the entry is deleted 7 days later (decision 0031). */
  at: string
}

export type OutboxEntry = Owner & {
  clientId: string
  /** The phone's clock at save (ISO): the entry's `savedOnDeviceAt` and the queue's order. */
  savedAt: string
  payload: EntryPayload
  /** For the queue row: "Diary · Block C · 2 photos · 3.1 MB · saved 08:14". */
  label: { projectName: string; areaName: string | null }
  photoCount: number
  bytes: number
  status: EntryStatus
  attempts: number
  /** Epoch ms; null = send at the next run. */
  nextAttemptAt: number | null
  refusal: Refusal | null
  /** It waited because the phone was offline or a send failed: the server's `queued`. */
  waited: boolean
}

export type PhotoStatus = 'pending' | 'uploaded' | 'rejected'

export type OutboxPhoto = Omit<PreparedPhoto, 'width' | 'height'> & {
  clientId: string
  position: number
  fileId: string | null
  thumbFileId: string | null
  status: PhotoStatus
  /** Uploads started for this photo that never finished: aborted on `too_many_uploads`. */
  abandoned: string[]
}

export type SetupRecord = Owner & { savedAt: string; setup: DiarySetup }

/**
 * The last signed-in person, for the offline start (decision 0031): `me`, scrubbed, with the
 * session's expiry (ISO); no offline start after it.
 */
export type SessionRecord = { key: 'last'; savedAt: string; expiresAt: string; me: Me }
