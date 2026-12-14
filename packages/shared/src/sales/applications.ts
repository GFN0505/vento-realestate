import { Decimal } from '../common/decimal'
import type { KycSourceOfFunds } from './kyc'

// The buyer application form (Sales slice 4 plan §2, §5). Fixed values, words and the pure rules
// the API, the web and the public page's script share. No zod here: `apply.js` (decision 0046)
// imports this file by path. These are product settings, not statutory values.

/** A link works for 14 days from when it's sent. */
export const APPLICATION_LINK_DAYS = 14
/**
 * Personal data and files are erased this long after an application is declined, after a
 * submission nobody reviewed was submitted (owner, 14 Dec 2026), and (the prefill only) after a
 * link expired or was withdrawn (owner, question 5).
 */
export const APPLICATION_ERASE_AFTER_DAYS = 90
/** Open (sent, not expired) links an organization may have at once. */
export const MAX_OPEN_APPLICATION_LINKS = 500
/** Open links one person may have sent at once (security review L5), beside the organization's. */
export const MAX_OPEN_APPLICATION_LINKS_PER_SENDER = 100
/** Refused submits after which a link locks (and its sender is told). */
export const MAX_REFUSED_SUBMITS = 10

export const APPLICATION_STATUSES = [
  'sent',
  'submitted',
  'accepted',
  'declined',
  'expired',
  'withdrawn',
] as const
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number]

/** Status words: always written, never colour alone. "To review" is what a submitted one waits for. */
export const APPLICATION_STATUS_LABELS: Readonly<Record<ApplicationStatus, string>> = {
  sent: 'Sent',
  submitted: 'To review',
  accepted: 'Accepted',
  declined: 'Declined',
  expired: 'Expired',
  withdrawn: 'Withdrawn',
}

/** The Applications tab's chips. */
export const APPLICATION_CHIPS = ['to_review', 'sent', 'accepted', 'declined', 'expired'] as const
export type ApplicationChip = (typeof APPLICATION_CHIPS)[number]

/** How the list sorts; plain here so the web's address parser carries no zod. */
export const APPLICATION_LIST_SORTS = ['submitted', 'sent', 'applicant'] as const

export const APPLICATION_CHIP_LABELS: Readonly<Record<ApplicationChip, string>> = {
  to_review: 'To review',
  sent: 'Sent',
  accepted: 'Accepted',
  declined: 'Declined',
  expired: 'Expired',
}

/** `person`: Withdraw link. `replaced`: Send again. `locked`: the 10th refused submit (System). */
export const APPLICATION_WITHDRAWN_REASONS = ['person', 'replaced', 'locked'] as const
export type ApplicationWithdrawnReason = (typeof APPLICATION_WITHDRAWN_REASONS)[number]

export const APPLICATION_DECLINE_REASONS = [
  'incomplete',
  'duplicate',
  'not_a_fit',
  'asked_to_stop',
  'other',
] as const
export type ApplicationDeclineReason = (typeof APPLICATION_DECLINE_REASONS)[number]

export const APPLICATION_DECLINE_REASON_LABELS: Readonly<Record<ApplicationDeclineReason, string>> =
  {
    incomplete: 'Incomplete',
    duplicate: 'Duplicate',
    not_a_fit: 'Not a fit',
    asked_to_stop: 'Asked us to stop',
    other: 'Other',
  }

export const APPLICATION_DECLINE_NOTE_MIN = 3
export const APPLICATION_DECLINE_NOTE_MAX = 300
/** The prospect's name an agent may type when sending: the contact name's limit. */
export const APPLICATION_PREFILL_NAME_MAX = 120

/** "APP-0031": an application's reference, per organization. */
export function applicationRef(n: number): string {
  return `APP-${String(n).padStart(4, '0')}`
}

/**
 * What a row reads as now: a `sent` link past its expiry is `expired` before the sweep moves it
 * (plan §2), so no screen ever offers a dead link.
 */
export function applicationStatusAt(
  status: ApplicationStatus,
  expiresAt: Date | string,
  now: Date = new Date(),
): ApplicationStatus {
  if (status !== 'sent') return status
  return new Date(expiresAt).getTime() <= now.getTime() ? 'expired' : 'sent'
}

/**
 * Why an application's personal data is gone, stored with the erasure. `asked_to_stop`: declined
 * as *Asked us to stop* (and the earlier links it replaced), erased at once. `declined`: 90 days
 * after the decline. `not_reviewed`: submitted and left unreviewed for 90 days; it is neither
 * accepted nor declined by the timer (owner, 14 Dec 2026). `link_ended`: an expired or withdrawn
 * link's prefill, 90 days after it ended.
 */
export const APPLICATION_ERASED_REASONS = [
  'asked_to_stop',
  'declined',
  'not_reviewed',
  'link_ended',
] as const
export type ApplicationErasedReason = (typeof APPLICATION_ERASED_REASONS)[number]

export const APPLICATION_ERASED_REASON_LABELS: Readonly<Record<ApplicationErasedReason, string>> = {
  asked_to_stop: 'Asked us to stop',
  declined: `${APPLICATION_ERASE_AFTER_DAYS} days after it was declined`,
  not_reviewed: 'Not reviewed in time',
  link_ended: `${APPLICATION_ERASE_AFTER_DAYS} days after the link ended`,
}

// Form options (per company) ------------------------------------------------------------------

/** The optional questions a company may turn on, in the order the form asks them. */
export const APPLICATION_QUESTIONS = [
  'nextOfKin',
  'employer',
  'preferredContact',
  'heardFrom',
  'jointApplicant',
] as const
export type ApplicationQuestion = (typeof APPLICATION_QUESTIONS)[number]
export type ApplicationQuestions = Readonly<Record<ApplicationQuestion, boolean>>

export const APPLICATION_QUESTION_LABELS: Readonly<Record<ApplicationQuestion, string>> = {
  nextOfKin: 'Next of kin',
  employer: 'Employer',
  preferredContact: 'Preferred contact method',
  heardFrom: 'How did you hear about us?',
  jointApplicant: 'Joint applicant (for information only)',
}

/** No row: every optional question off. */
export const NO_APPLICATION_QUESTIONS: ApplicationQuestions = {
  nextOfKin: false,
  employer: false,
  preferredContact: false,
  heardFrom: false,
  jointApplicant: false,
}

export const PREFERRED_CONTACT_METHODS = ['whatsapp', 'call', 'email'] as const
export type PreferredContactMethod = (typeof PREFERRED_CONTACT_METHODS)[number]
export const PREFERRED_CONTACT_LABELS: Readonly<Record<PreferredContactMethod, string>> = {
  whatsapp: 'WhatsApp',
  call: 'Phone call',
  email: 'Email',
}

export const HEARD_FROM_SOURCES = [
  'instagram',
  'facebook',
  'referral',
  'realtor',
  'website',
  'webinar',
  'walk_in',
  'other',
] as const
export type HeardFromSource = (typeof HEARD_FROM_SOURCES)[number]
export const HEARD_FROM_LABELS: Readonly<Record<HeardFromSource, string>> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  referral: 'A friend or family member',
  realtor: 'A realtor',
  website: 'Your website',
  webinar: 'A webinar',
  walk_in: 'I walked in',
  other: 'Other',
}

export const APPLICATION_INTRO_MAX = 600
export const APPLICATION_DECLARATION_MIN = 20
export const APPLICATION_DECLARATION_MAX = 3_000

/**
 * The neutral declaration a company's form uses until its lawyers replace it (owner, question 4).
 * Settings marks it "Default wording" and the send sheet warns while it's in use; prospects never
 * see the word "placeholder".
 */
export const DEFAULT_APPLICATION_DECLARATION =
  'I confirm that the details in this application are true and complete to the best of my knowledge. I understand that the developer will use them to check my identity and to consider my application, and that sending this application does not reserve a property or commit either of us to a sale.'

export function isDefaultDeclaration(text: string): boolean {
  return text.trim() === DEFAULT_APPLICATION_DECLARATION
}

/**
 * The fixed privacy notice above **Submit application** and on the paper form (NDPA 2023 s.27;
 * owner, question 4; security review M4): who holds the data, why and on what basis, how long,
 * where it's stored, the person's rights and whom to ask. Never editable. Counsel signs off the
 * wording before `sales.applications` is released (decision 0047).
 */
export function applicationPrivacyNotice(company: string, email: string | null): string {
  const ask = email ? `write to ${email}` : `ask ${company}`
  return [
    `${company} holds these details to process your application and to meet its legal duty to check who it sells to (KYC and anti-money-laundering rules).`,
    `If your application is declined, or nobody reviews it, they're deleted after ${APPLICATION_ERASE_AFTER_DAYS} days. If it's accepted, they're kept as your KYC records for as long as the law requires.`,
    "They're stored securely in the EU.",
    `To see, correct or delete them, or to object to how they're used, ${ask}. You can also complain to the Nigeria Data Protection Commission (NDPC).`,
  ].join(' ')
}

// Rules ---------------------------------------------------------------------------------------

/** The statutory rule `aml.source_of_funds_threshold` as of the submission's Lagos date. */
export type ApplicationSofRule = { value: string; verifiedAt: Date | string | null } | null

/**
 * Whether the form must ask where the money comes from (plan §2): always while the rule is
 * missing or unverified, and when no unit or type was chosen; otherwise when the chosen unit's
 * list price reaches the threshold. A chosen type counts at its highest sellable price, the
 * cautious reading. `interestPriceNgn` is null when nothing was chosen.
 */
export function applicationSofRequired(
  rule: ApplicationSofRule,
  interestPriceNgn: string | null,
): boolean {
  if (!rule || rule.verifiedAt === null) return true
  if (interestPriceNgn === null) return true
  return new Decimal(interestPriceNgn).gte(rule.value)
}

/** "Adaeze" from "Adaeze Okonkwo": the thank-you and the toast name people this way. */
export function firstName(name: string): string {
  const first = name.trim().split(/\s+/)[0]
  return first && first !== '' ? first : name.trim()
}

/** "28 Dec" in Lagos: the day a link stops working, for the toast. */
export function applicationExpiryText(expiresAt: Date | string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    day: 'numeric',
    month: 'short',
  }).format(new Date(expiresAt))
}

/** Every fixed sentence of the feature, so the API, the page, the PDF and the web agree. */
export const APPLICATION_WORDS = {
  title: (company: string) => `${company} · Application to buy`,
  haveIdReady: 'Have your ID ready. This takes about 5 minutes.',
  linkLine: `The link works once and expires in ${APPLICATION_LINK_DAYS} days.`,
  linkReady: (name: string | null, expiresAt: Date | string) =>
    `Application link ready${name ? ` for ${firstName(name)}` : ''}. It works once and expires on ${applicationExpiryText(expiresAt)}.`,
  thanks: (applicantName: string, company: string) =>
    `Thank you, ${firstName(applicantName)}. ${company} has your application and will be in touch.`,
  usedLink: (company: string | null) =>
    `This application link has already been used or has expired. Ask ${company ?? 'the developer'} for a new one.`,
  jointNote: "We'll contact you about the joint applicant's own checks.",
  confirmTick: 'I confirm these details are true',
  typeFullName: 'Type your full name',
  submit: 'Submit application',
  tooManyOpen: `Your organization has ${MAX_OPEN_APPLICATION_LINKS} open application links. Withdraw ones nobody needs, then send this one.`,
  tooManyOpenForSender: `You have ${MAX_OPEN_APPLICATION_LINKS_PER_SENDER} open application links. Withdraw ones nobody needs, then send this one.`,
  emptyList: 'No applications yet. Send a form and buyers fill in their own details and KYC.',
  defaultDeclarationWarning:
    'This company’s form uses the default declaration. Ask your lawyers for your own wording.',
  idAgainNoScript:
    "Type your ID number again and add the photo again. We don't keep them until you submit.",
} as const

// The form's steps and fields: one description the public page, its script and the blank PDF
// all lay out, so the three can't ask different things (plan §14 risk 9).

export type ApplicationFieldKind =
  | 'line'
  | 'text'
  | 'date'
  | 'phone'
  | 'email'
  | 'country'
  | 'choice'
  | 'yes_no'
  | 'id_number'
  | 'file'

/** When a field applies: always, to a person or a company, to some ID types, or when asked. */
export type ApplicationFieldWhen =
  | 'always'
  | 'individual'
  | 'company'
  | 'passport'
  | 'id_expires'
  | 'source_of_funds'
  | 'source_of_funds_other'
  | 'pep_yes'
  | 'heard_other'

export type ApplicationField = {
  /** The submission's field name. */
  key: string
  label: string
  kind: ApplicationFieldKind
  when: ApplicationFieldWhen
  optional?: true
  options?: readonly { value: string; label: string }[]
}

export type ApplicationStep = {
  key: 'about' | 'id' | 'funds' | 'public_office' | 'more' | 'interest' | 'declaration'
  title: string
  /** A company question this step's fields belong to (`more` only). */
  question?: ApplicationQuestion
  fields: readonly ApplicationField[]
}

const options = <T extends string>(values: readonly T[], labels: Readonly<Record<T, string>>) =>
  values.map((value) => ({ value, label: labels[value] }))

const ID_TYPE_OPTIONS = [
  { value: 'nin', label: 'NIN' },
  { value: 'passport', label: 'Passport' },
  { value: 'drivers_licence', label: "Driver's licence" },
] as const

const SOURCE_OF_FUNDS_OPTIONS: readonly { value: KycSourceOfFunds; label: string }[] = [
  { value: 'employment', label: 'Employment' },
  { value: 'business', label: 'Business' },
  { value: 'savings_investments', label: 'Savings or investments' },
  { value: 'gift_inheritance', label: 'Gift or inheritance' },
  { value: 'sale_of_property', label: 'Sale of property' },
  { value: 'other', label: 'Other' },
]

/** The fixed steps, then the company's optional questions (`more`), interest and declaration. */
export const APPLICATION_STEPS: readonly ApplicationStep[] = [
  {
    key: 'about',
    title: 'About you',
    fields: [
      {
        key: 'kind',
        label: 'Applying as',
        kind: 'choice',
        when: 'always',
        options: [
          { value: 'individual', label: 'A person' },
          { value: 'company', label: 'A company' },
        ],
      },
      { key: 'name', label: 'Full name (or the company’s name)', kind: 'line', when: 'always' },
      { key: 'phone', label: 'Phone, with country code', kind: 'phone', when: 'always' },
      { key: 'email', label: 'Email', kind: 'email', when: 'always', optional: true },
      { key: 'country', label: 'Country you live in', kind: 'country', when: 'always' },
      {
        key: 'address',
        label: 'Residential address (or registered address)',
        kind: 'text',
        when: 'always',
      },
      { key: 'rcNumber', label: 'RC number', kind: 'line', when: 'company' },
      { key: 'cacFile', label: 'CAC certificate (JPEG or PDF)', kind: 'file', when: 'company' },
      { key: 'directorName', label: 'Director’s full name', kind: 'line', when: 'company' },
    ],
  },
  {
    key: 'id',
    title: 'Your ID',
    fields: [
      { key: 'idType', label: 'ID type', kind: 'choice', when: 'always', options: ID_TYPE_OPTIONS },
      { key: 'idIssuingCountry', label: 'Issuing country', kind: 'country', when: 'passport' },
      { key: 'idNumber', label: 'ID number', kind: 'id_number', when: 'always' },
      { key: 'idExpiresOn', label: 'Expiry date', kind: 'date', when: 'id_expires' },
      { key: 'idScanFile', label: 'Photo of your ID (JPEG)', kind: 'file', when: 'always' },
    ],
  },
  {
    key: 'funds',
    title: 'Work and funds',
    fields: [
      { key: 'occupation', label: 'Occupation', kind: 'line', when: 'individual' },
      {
        key: 'sourceOfFunds',
        label: 'Where the money comes from',
        kind: 'choice',
        when: 'source_of_funds',
        options: SOURCE_OF_FUNDS_OPTIONS,
      },
      {
        key: 'sourceOfFundsNote',
        label: 'Tell us more about where the money comes from',
        kind: 'text',
        when: 'source_of_funds_other',
      },
    ],
  },
  {
    key: 'public_office',
    title: 'Public office',
    fields: [
      {
        key: 'pep',
        label:
          'Do you (or the director) hold, or have you held, a senior public office, or are you close family or a close associate of someone who has?',
        kind: 'yes_no',
        when: 'always',
      },
      { key: 'pepNote', label: 'Which role?', kind: 'text', when: 'pep_yes' },
    ],
  },
  {
    key: 'more',
    title: 'More about you',
    fields: [],
  },
  {
    key: 'interest',
    title: 'What you’re interested in',
    fields: [
      {
        key: 'interest',
        label: 'Unit or home type',
        kind: 'choice',
        when: 'always',
        optional: true,
      },
      {
        key: 'planTemplateId',
        label: 'Payment plan',
        kind: 'choice',
        when: 'always',
        optional: true,
      },
    ],
  },
  {
    key: 'declaration',
    title: 'Declaration',
    fields: [
      {
        key: 'declarationConfirmed',
        label: 'I confirm these details are true',
        kind: 'choice',
        when: 'always',
      },
      { key: 'declarationName', label: 'Type your full name', kind: 'line', when: 'always' },
    ],
  },
]

/** The company's optional questions as fields, in the form's order. */
export const APPLICATION_QUESTION_FIELDS: Readonly<
  Record<ApplicationQuestion, readonly ApplicationField[]>
> = {
  nextOfKin: [
    { key: 'nextOfKinName', label: 'Next of kin: full name', kind: 'line', when: 'always' },
    {
      key: 'nextOfKinRelationship',
      label: 'Next of kin: relationship to you',
      kind: 'line',
      when: 'always',
    },
    { key: 'nextOfKinPhone', label: 'Next of kin: phone', kind: 'phone', when: 'always' },
  ],
  employer: [
    { key: 'employerName', label: 'Employer', kind: 'line', when: 'always' },
    {
      key: 'employerAddress',
      label: 'Employer’s address',
      kind: 'text',
      when: 'always',
      optional: true,
    },
  ],
  preferredContact: [
    {
      key: 'preferredContact',
      label: 'How should we contact you?',
      kind: 'choice',
      when: 'always',
      options: options(PREFERRED_CONTACT_METHODS, PREFERRED_CONTACT_LABELS),
    },
  ],
  heardFrom: [
    {
      key: 'heardFrom',
      label: 'How did you hear about us?',
      kind: 'choice',
      when: 'always',
      options: options(HEARD_FROM_SOURCES, HEARD_FROM_LABELS),
    },
    {
      key: 'heardFromNote',
      label: 'Tell us where',
      kind: 'line',
      when: 'heard_other',
      optional: true,
    },
  ],
  jointApplicant: [
    {
      key: 'jointName',
      label: 'Joint applicant: full name',
      kind: 'line',
      when: 'always',
      optional: true,
    },
    {
      key: 'jointRelationship',
      label: 'Joint applicant: relationship to you',
      kind: 'line',
      when: 'always',
      optional: true,
    },
    {
      key: 'jointPhone',
      label: 'Joint applicant: phone',
      kind: 'phone',
      when: 'always',
      optional: true,
    },
    {
      key: 'jointEmail',
      label: 'Joint applicant: email',
      kind: 'email',
      when: 'always',
      optional: true,
    },
  ],
}

/** The steps as a form under these options asks them (`more` filled, or left out when empty). */
export function applicationStepsFor(questions: ApplicationQuestions): ApplicationStep[] {
  const more = APPLICATION_QUESTIONS.filter((q) => questions[q]).flatMap(
    (q) => APPLICATION_QUESTION_FIELDS[q],
  )
  return APPLICATION_STEPS.flatMap((step) => {
    if (step.key !== 'more') return [step]
    return more.length ? [{ ...step, fields: more }] : []
  })
}

/** An ID that expired before today: the field says so without repeating anything typed. */
export function idExpiredMessage(type: 'nin' | 'passport' | 'drivers_licence'): string {
  const what = type === 'drivers_licence' ? 'licence' : type === 'passport' ? 'passport' : 'ID'
  return `This ${what} has expired. Use one that's still valid.`
}

/**
 * The public page's fixed words (design application-form.md §2–§5): the server's HTML and the
 * page's script both read them, so the two never say different things.
 */
export const APPLICATION_PAGE_WORDS = {
  h1: 'Application to buy',
  progress: (step: number, of: number) => `Step ${step} of ${of}`,
  next: 'Next',
  back: 'Back',
  submit: 'Submit application',
  sending: (percent: number) => `Sending… ${percent}%`,
  stillSending:
    'Still sending. Large photos take longer on a slow connection. Keep this page open.',
  sendFailed:
    "We couldn't send your application. Your answers are still here. Check your connection and try again.",
  tryAgain: 'Try again',
  offline: "You're offline. Sending needs a connection.",
  tooMany: 'Too many tries. Wait a minute and try again.',
  maybeSent: (company: string) =>
    `If you just sent your application, it may have gone through. Ask ${company} to confirm.`,
  checkAnswers: (n: number) => (n === 1 ? 'Check 1 answer' : `Check ${n} answers`),
  tooBig: 'Your files are too big to send together. Use smaller photos and try again.',
  serverFault: "We couldn't send your application. Check your answers and try again.",
  oneMore: 'One more answer needed: where the money for this purchase comes from.',
  goToFunds: (step: number) => `Go to step ${step}`,
  chosenForYou: (company: string) => `Chosen for you by ${company}. You can change it.`,
  notSure: "I'm not sure yet",
  photo: {
    choose: 'Take or choose a photo',
    chooseCac: 'Choose a photo or PDF',
    hint: 'JPEG photo, up to 10 MB.',
    hintCac: 'A photo (JPEG) or a PDF, up to 10 MB.',
    preparing: 'Preparing photo…',
    added: 'Photo added.',
    change: 'Change photo',
    remove: 'Remove',
    alt: 'Your ID photo',
    notJpeg: "That file isn't a JPEG photo. Take a new photo or choose a JPEG.",
    notJpegOrPdf: "That file isn't a JPEG photo or a PDF. Choose a photo or a PDF.",
    tooBig: (mb: number) => `That file is ${mb} MB. The limit is 10 MB. Use a smaller photo.`,
    unreadable: "We couldn't read that photo. Take it again or choose another.",
  },
  emailTypo: (suggestion: string) => `Did you mean ${suggestion}?`,
  domainButton: (domain: string) => `Use ${domain}`,
  thanksTitle: (company: string) => `Thank you · ${company}`,
  thanksHeading: (applicantName: string) => `Thank you, ${firstName(applicantName)}.`,
  thanksBody: (company: string) => `${company} has your application and will be in touch.`,
  reference: (ref: string) => `Your reference is ${ref}. Quote it if you contact us.`,
  questions: 'Questions?',
  rateLimited: 'Too many requests. Try again in a minute.',
  malformed: "Something in this form didn't come through. Check your answers and try again.",
  /** The page title once a link can't be used (the band's "Application to buy" no longer fits). */
  goneTitle: 'Application link',
  failed: 'Something went wrong on our side. Try again in a minute.',
} as const

/** The honeypot's field: a name no browser's autofill knows, so only bots fill it. */
export const APPLICATION_HONEYPOT = 'hp_ref'

/** Application files: at most two parts, 10 MB each (spec, abuse protection). */
export const APPLICATION_FILE_MAX_BYTES = 10 * 1024 * 1024
