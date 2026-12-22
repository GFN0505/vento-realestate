import type { SaveBrandingInput } from '@vento/shared'

// The golden thread's branding (Sales plan §10): fictional details only. The logos are the seed's
// specimen PNGs (sample-files.ts), in the brand's colour.

type BrandSeed = Omit<SaveBrandingInput, 'expectedVersion' | 'logoFileId'> & {
  logoRgb: [number, number, number]
}

export const ORGANIZATION_BRAND: BrandSeed = {
  logoRgb: [0x14, 0x53, 0x2d],
  primary: '#14532D',
  accent: null,
  phone: '+234 801 234 5678',
  email: 'sales@ventohomes.ng',
  address: '12 Admiralty Way, Lekki Phase 1, Lagos',
  website: 'https://ventohomes.ng',
  tagline: 'Homes built to last',
  whatsapp: '08012345678',
  instagram: '@ventohomes',
  facebook: 'ventohomes',
  xHandle: '@ventohomes',
  tiktok: null,
}

/** Parkview Residences SPV Ltd sells under its own name and colour. */
export const PARKVIEW = 'Parkview Residences SPV Ltd'

export const PARKVIEW_BRAND: BrandSeed = {
  logoRgb: [0x1e, 0x3a, 0x8a],
  primary: '#1E3A8A',
  accent: '#B45309',
  phone: '+234 802 555 0101',
  email: 'hello@parkviewresidences.ng',
  address: '4 Bourdillon Road, Ikoyi, Lagos',
  website: 'https://parkviewresidences.ng',
  tagline: 'City living, Ikoyi',
  whatsapp: '+2348025550101',
  instagram: 'parkviewikoyi',
  facebook: null,
  xHandle: null,
  tiktok: null,
}

/** The project whose price sheet the seed shares. */
export const SHARED_PROJECT = 'Victoria Gardens Phase 2'
