import { z } from 'zod'
import { id } from '../common/schemas'

// Company branding (Sales slice 3, plan §5): the organization's row and a company's own. Every
// field but the primary colour is optional; empty text is "not set". The same schemas drive the
// Settings form, so messages are for the person typing.

const HEX = /^#[0-9A-Fa-f]{6}$/

/** "#14532d" → "#14532D". */
export const hexColour = z
  .string()
  .trim()
  .regex(HEX, { message: 'Pick a colour, or type one like #14532D' })
  .transform((v) => v.toUpperCase())

/** Empty or whitespace becomes null: the field isn't set. */
const optionalText = (max: number, message: string) =>
  z
    .string()
    .trim()
    .max(max, { message })
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional()
    .transform((v) => v ?? null)

const PHONE = /^\+?[0-9 ()-]{5,30}$/

export const brandPhone = optionalText(30, 'Keep the phone number under 30 characters').refine(
  (v) => v === null || PHONE.test(v),
  { message: 'Enter a phone number, like +234 801 234 5678' },
)

export const brandEmail = optionalText(254, 'Enter a shorter email address').refine(
  (v) => v === null || z.email().safeParse(v).success,
  { message: 'Enter an email address, like sales@yourcompany.ng' },
)

/** "yourcompany.ng" and "http://…" both become "https://…" (plan §3: stored as https only). */
export function normaliseWebsite(value: string): string {
  const v = value.trim()
  if (/^https:\/\//i.test(v)) return `https://${v.slice(8)}`
  if (/^http:\/\//i.test(v)) return `https://${v.slice(7)}`
  return `https://${v}`
}

export const brandWebsite = optionalText(200, 'Enter a shorter website address')
  .transform((v) => (v === null ? null : normaliseWebsite(v)))
  .refine(
    (v) => {
      if (v === null) return true
      if (v.length > 200) return false
      try {
        const url = new URL(v)
        return url.protocol === 'https:' && url.hostname.includes('.') && !url.username
      } catch {
        return false
      }
    },
    { message: 'Enter a website, like yourcompany.ng' },
  )

/**
 * A WhatsApp number in E.164 ("+2348012345678"), from what people type: spaces, dashes and
 * brackets go, and a Nigerian "0801…" becomes "+234801…".
 */
export function normaliseWhatsapp(value: string): string {
  const digits = value.replace(/[\s()-]/g, '')
  if (/^0\d{10}$/.test(digits)) return `+234${digits.slice(1)}`
  if (/^234\d{10}$/.test(digits)) return `+${digits}`
  return digits
}

const E164 = /^\+[1-9]\d{7,14}$/

export const brandWhatsapp = optionalText(30, 'Keep the WhatsApp number under 30 characters')
  .transform((v) => (v === null ? null : normaliseWhatsapp(v)))
  .refine((v) => v === null || E164.test(v), {
    message: 'Enter a WhatsApp number, like +234 801 234 5678',
  })

/** "+2348012345678" → "+234 801 234 5678"; other countries as stored. */
export function whatsappText(e164: string): string {
  const m = /^\+234(\d{3})(\d{3})(\d{4})$/.exec(e164)
  return m ? `+234 ${m[1]} ${m[2]} ${m[3]}` : e164
}

const SOCIAL_HOSTS =
  /^(https?:\/\/)?(www\.|m\.)?(instagram\.com|facebook\.com|fb\.com|x\.com|twitter\.com|tiktok\.com)\//i

/** "@ventohomes", "instagram.com/ventohomes/" and "ventohomes" are all "ventohomes". */
export function normaliseHandle(value: string): string {
  return value
    .trim()
    .replace(SOCIAL_HOSTS, '')
    .replace(/[/?#].*$/, '')
    .replace(/^@/, '')
}

const HANDLE = /^[A-Za-z0-9._]{1,30}$/
/** Facebook takes the page name too ("Vento Homes"). */
const PAGE = /^[A-Za-z0-9._ -]{1,50}$/

const handle = (pattern: RegExp, example: string) =>
  optionalText(120, 'Enter a shorter handle')
    .transform((v) => (v === null ? null : normaliseHandle(v) || null))
    .refine((v) => v === null || pattern.test(v), { message: `Enter a handle, like ${example}` })

/** The fields a person sets, for the organization or a company. */
export const brandFields = {
  /** A finished `brand_logo` upload, the current logo, or null for none. */
  logoFileId: id.nullable(),
  primary: hexColour,
  accent: hexColour.nullable(),
  phone: brandPhone,
  email: brandEmail,
  address: optionalText(300, 'Keep the address under 300 characters'),
  website: brandWebsite,
  tagline: optionalText(80, 'Keep the tagline to 80 characters'),
  whatsapp: brandWhatsapp,
  instagram: handle(HANDLE, '@yourcompany'),
  facebook: handle(PAGE, 'yourcompany'),
  xHandle: handle(HANDLE, '@yourcompany'),
  tiktok: handle(HANDLE, '@yourcompany'),
}

export const saveBrandingInput = z.strictObject({
  /** 0 before the first save. */
  expectedVersion: z.number().int().min(0),
  ...brandFields,
})
export type SaveBrandingInput = z.input<typeof saveBrandingInput>

export const saveCompanyBrandingInput = z.discriminatedUnion('mode', [
  z.strictObject({ entityId: id, mode: z.literal('same') }),
  z.strictObject({
    entityId: id,
    mode: z.literal('own'),
    /** 0 when the company has no row of its own yet. */
    expectedVersion: z.number().int().min(0),
    ...brandFields,
  }),
])
export type SaveCompanyBrandingInput = z.input<typeof saveCompanyBrandingInput>

export const getBrandingInput = z.strictObject({ entityId: id.optional() })

/** The live preview: a draft brand, nothing stored. */
export const brandingPreviewInput = z.strictObject({
  entityId: id.optional(),
  ...brandFields,
})

/** A saved brand row, as Settings shows it. */
export const brand = z.object({
  logoFileId: id.nullable(),
  primary: z.string(),
  accent: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  address: z.string().nullable(),
  website: z.string().nullable(),
  tagline: z.string().nullable(),
  whatsapp: z.string().nullable(),
  instagram: z.string().nullable(),
  facebook: z.string().nullable(),
  xHandle: z.string().nullable(),
  tiktok: z.string().nullable(),
  version: z.number().int().min(1),
})
export type Brand = z.infer<typeof brand>

/** What an output draws with (contrast.ts), plus whether the chosen primary was deepened. */
export const resolvedBrandColours = z.object({
  primary: z.string(),
  onPrimary: z.string(),
  accent: z.string(),
  primaryDeepened: z.boolean(),
  accentDeepened: z.boolean(),
})

export const brandingView = z.object({
  /** null until the first save: outputs use the default. */
  organization: brand.nullable(),
  /** Only when `entityId` was asked for. */
  company: z
    .object({
      entityId: id,
      name: z.string(),
      mode: z.enum(['same', 'own']),
      brand: brand.nullable(),
    })
    .nullable(),
  /** The brand that applies (the company's own, else the organization's, else the default). */
  resolved: resolvedBrandColours,
  /** A 5-minute link to the resolved logo, for the form's preview. */
  logoUrl: z.string().nullable(),
  can: z.object({ edit: z.boolean(), editCompany: z.boolean() }),
})
export type BrandingView = z.infer<typeof brandingView>

export const brandingPreview = z.object({
  /** The price sheet's first page as HTML, for a sandboxed iframe. */
  sheetHtml: z.string(),
  /** The letter's heading as HTML. */
  letterHeadHtml: z.string(),
  deepened: z.boolean(),
})
export type BrandingPreview = z.infer<typeof brandingPreview>
