import type { ApplicationQuestion } from '@vento/shared'

// Settings → Application form's words (Sales spec UI copy, slice 4 plan §8).

export const FORM_COPY = {
  title: 'Application form',
  description: 'What buyers fill in when you send them a form.',
  company: 'Company',
  questions: 'Optional questions',
  questionsHint: 'Each is off until you turn it on.',
  intro: 'Intro',
  introHint: 'Shown at the top of the form. Leave it blank for none.',
  declaration: 'Declaration',
  declarationHint: 'They tick “I confirm these details are true” and type their name to sign.',
  defaultWording: 'Default wording',
  defaultHint: 'Neutral wording, for your lawyers to replace.',
  declarationPlaceholder: 'Your declaration, for your lawyers to replace',
  fixed:
    'ID, address, occupation, source of funds and public office are always asked when the rules require them.',
  save: 'Save form',
  saved: (company: string) => `Application form saved for ${company}`,
  staleTitle: (name: string | null) =>
    `${name ?? 'Someone'} saved this form while you were editing.`,
  staleLead: "What's different in theirs:",
  staleSame: 'Theirs matches what you have here.',
  theirWords: (label: string) => `${label} is different. See theirs`,
  useTheirs: 'Use theirs',
  keepMine: 'Keep mine',
  none: 'None',
  useDefault: 'Use default wording',
  preview: 'Preview',
  previewPdf: 'Download PDF',
  pdfSaved: 'PDF downloaded',
  previewTitle: 'Preview: application form',
  previewLoading: 'Updating the preview…',
  previewWaiting: 'Fix the highlighted fields to see the preview.',
  previewFailed: "The preview couldn't load. It will try again when you next change something.",
  loadFailed: "The application form couldn't load. Check your connection and try again.",
  noCompany: 'No company to set up yet. Add one in Settings → Companies.',
  discardTitle: 'Discard your changes?',
  discardConfirm: 'Discard changes',
  discardBody: "What you've entered here isn't saved yet.",
  readOnly: (company: string) =>
    `Only people who edit documents for ${company} can change this form.`,
  updatedBy: (name: string) => `Last changed by ${name}.`,
} as const

/** What each optional question asks, under its switch. */
export const QUESTION_HINTS: Record<ApplicationQuestion, string> = {
  nextOfKin: 'Name, relationship and phone',
  employer: 'Name and address',
  preferredContact: 'WhatsApp, a call or email',
  heardFrom: 'Instagram, a referral, a realtor and more',
  jointApplicant: 'Name, relationship, phone and email. Never a second buyer.',
}
