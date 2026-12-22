import { z } from 'zod'
import { id } from '../common/schemas'
import { HIDDEN_CHARACTERS_IN_TEXT_MESSAGE, hasHiddenCharactersInText } from '../common/text'
import {
  APPLICATION_DECLARATION_MAX,
  APPLICATION_DECLARATION_MIN,
  APPLICATION_INTRO_MAX,
} from './applications'

// A company's application form options (Sales slice 4 plan §2, §5): which optional questions it
// asks, its intro and its declaration. The KYC questions aren't here: they can't be turned off.

export const applicationQuestions = z.strictObject({
  nextOfKin: z.boolean(),
  employer: z.boolean(),
  preferredContact: z.boolean(),
  heardFrom: z.boolean(),
  jointApplicant: z.boolean(),
})

const noHiddenText = (v: string) => !hasHiddenCharactersInText(v)

/** Up to 600 characters; blank means no intro. */
export const applicationIntro = z
  .string()
  .trim()
  .max(APPLICATION_INTRO_MAX, {
    message: `Use ${APPLICATION_INTRO_MAX.toLocaleString('en-NG')} characters or fewer`,
  })
  .refine(noHiddenText, { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })
  .transform((v) => (v === '' ? null : v))
  .nullable()

export const applicationDeclaration = z
  .string()
  .trim()
  .min(APPLICATION_DECLARATION_MIN, {
    message: `Write the declaration, at least ${APPLICATION_DECLARATION_MIN} characters`,
  })
  .max(APPLICATION_DECLARATION_MAX, {
    message: `Use ${APPLICATION_DECLARATION_MAX.toLocaleString('en-NG')} characters or fewer`,
  })
  .refine(noHiddenText, { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })

/** What the settings page edits, and what Preview and Preview PDF draw before it's saved. */
export const applicationFormDraft = z.strictObject({
  questions: applicationQuestions,
  intro: applicationIntro,
  declaration: applicationDeclaration,
})
export type ApplicationFormDraft = z.input<typeof applicationFormDraft>

export const applicationFormInput = z.strictObject({ entityId: id })

export const saveApplicationFormInput = applicationFormDraft.extend({
  entityId: id,
  /** 0 before the first save. */
  expectedVersion: z.number().int().min(0),
})
export type SaveApplicationFormInput = z.input<typeof saveApplicationFormInput>

/**
 * Preview: the draft on the settings page (Documents edit), or with no draft the company's saved
 * form (anyone who can see the form reads it as it stands).
 */
export const previewApplicationFormInput = z.strictObject({
  entityId: id,
  draft: applicationFormDraft.optional(),
})

/** Preview PDF: the company's saved form, or the draft on the page. */
export const applicationFormPdfInput = z.strictObject({
  entityId: id,
  draft: applicationFormDraft.optional(),
})

export const applicationForm = z.object({
  entityId: id,
  companyName: z.string(),
  questions: applicationQuestions,
  intro: z.string().nullable(),
  declaration: z.string(),
  /** The neutral wording is in use (the badge and the send sheet's warning). */
  isDefaultDeclaration: z.boolean(),
  /** 0 until the first save. */
  version: z.number().int().min(0),
  updatedByName: z.string().nullable(),
  can: z.object({ edit: z.boolean() }),
})
export type ApplicationForm = z.infer<typeof applicationForm>

/**
 * What a link is answered under (plan §2): taken on the link's first open and kept, so a later
 * change to the options never changes a form someone is filling in or has submitted.
 */
export const formSnapshot = z.object({
  /** The options' version; 0 for the defaults. */
  version: z.number().int().min(0),
  questions: applicationQuestions,
  intro: z.string().nullable(),
  declaration: z.string(),
  isDefaultDeclaration: z.boolean(),
})
export type FormSnapshot = z.infer<typeof formSnapshot>

export const applicationFormPreview = z.object({ html: z.string() })
export type ApplicationFormPreview = z.infer<typeof applicationFormPreview>
