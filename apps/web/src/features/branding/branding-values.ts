import {
  type Brand,
  brandFields,
  DEFAULT_PRIMARY,
  saveBrandingInput,
  whatsappText,
} from '@vento/shared'
import { type Issues, problemsOf } from '@/features/sales/form-parts'

/*
 * The Branding form's values: every text field as typed, the logo as a file id. The shared
 * schemas trim, normalise (https://, E.164, handles without "@") and say what's wrong.
 */

export const TEXT_KEYS = [
  'primary',
  'accent',
  'phone',
  'email',
  'address',
  'website',
  'whatsapp',
  'instagram',
  'facebook',
  'xHandle',
  'tiktok',
  'tagline',
] as const
export type TextKey = (typeof TEXT_KEYS)[number]

export type BrandingValues = Record<TextKey, string> & { logoFileId: string | null }

/** Where the first problem's focus goes, top to bottom. */
export const FIELD_ORDER: readonly string[] = ['logoFileId', ...TEXT_KEYS]

const at = (handle: string | null) => (handle ? `@${handle}` : '')

/** A saved brand as the form shows it; none yet starts from the default colour. */
export function valuesFrom(brand: Brand | null): BrandingValues {
  return {
    logoFileId: brand?.logoFileId ?? null,
    primary: brand?.primary ?? DEFAULT_PRIMARY,
    accent: brand?.accent ?? '',
    phone: brand?.phone ?? '',
    email: brand?.email ?? '',
    address: brand?.address ?? '',
    website: brand?.website?.replace(/^https:\/\//, '') ?? '',
    whatsapp: brand?.whatsapp ? whatsappText(brand.whatsapp) : '',
    instagram: at(brand?.instagram ?? null),
    facebook: brand?.facebook ?? '',
    xHandle: at(brand?.xHandle ?? null),
    tiktok: at(brand?.tiktok ?? null),
    tagline: brand?.tagline ?? '',
  }
}

/** What the API takes: an empty accent is none. */
export function draftOf(values: BrandingValues) {
  return { ...values, accent: values.accent.trim() === '' ? null : values.accent }
}

export type Parsed =
  | { ok: true; input: ReturnType<typeof draftOf> }
  | { ok: false; problems: Record<string, string> }

/** Checks the whole form with the save's own schema. */
export function parseBranding(values: BrandingValues): Parsed {
  const draft = draftOf(values)
  const result = saveBrandingInput.safeParse({ expectedVersion: 0, ...draft })
  return result.success
    ? { ok: true, input: draft }
    : { ok: false, problems: problemsOf(result.error as Issues) }
}

/** One field's problem, for checking on blur. */
export function fieldProblem(key: TextKey, value: string): string | null {
  const raw = key === 'accent' && value.trim() === '' ? null : value
  const result = brandFields[key].safeParse(raw)
  return result.success ? null : (result.error.issues[0]?.message ?? null)
}

export function sameValues(a: BrandingValues, b: BrandingValues): boolean {
  return a.logoFileId === b.logoFileId && TEXT_KEYS.every((k) => a[k].trim() === b[k].trim())
}
