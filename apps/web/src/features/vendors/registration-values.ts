import {
  type AddRegistrationInput,
  addRegistrationInput,
  type RegistrationBody,
  type VendorRegistration,
} from '@vento/shared'

/** Add registration: the fields as typed, checked with the shared schema before sending. */

export type RegistrationFields = {
  body: RegistrationBody | ''
  bodyOther: string
  number: string
  expiresOn: string
}

export type RegistrationProblems = Partial<Record<keyof RegistrationFields | 'certificate', string>>

export const REGISTRATION_FIELD_ORDER: readonly (keyof RegistrationProblems)[] = [
  'body',
  'bodyOther',
  'number',
  'expiresOn',
  'certificate',
]

/** A renewal starts on the body it renews (and an Other body's name); its number may change. */
export const blankRegistration = (renewing?: VendorRegistration | null): RegistrationFields => ({
  body: renewing?.body ?? '',
  bodyOther: renewing?.bodyOther ?? '',
  number: '',
  expiresOn: '',
})

export function registrationInput(
  vendorId: string,
  f: RegistrationFields,
  certificateFileId: string | null,
): { ok: true; input: AddRegistrationInput } | { ok: false; problems: RegistrationProblems } {
  const problems: RegistrationProblems = {}
  if (!certificateFileId) problems.certificate = 'Add the certificate, a PDF or a photo'
  if (!f.expiresOn) problems.expiresOn = 'Enter the expiry date on the certificate'
  const input = {
    vendorId,
    body: f.body as RegistrationBody,
    bodyOther: f.body === 'other' ? f.bodyOther : null,
    number: f.number,
    expiresOn: f.expiresOn,
    certificateFileId: certificateFileId ?? '',
  }
  const parsed = addRegistrationInput.safeParse(input)
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = issue.path[0]
      const field = key === 'certificateFileId' ? 'certificate' : (key as keyof RegistrationFields)
      if (REGISTRATION_FIELD_ORDER.includes(field) && !problems[field]) {
        problems[field] = issue.message
      }
    }
  }
  if (Object.keys(problems).length > 0 || !parsed.success) return { ok: false, problems }
  return { ok: true, input }
}
