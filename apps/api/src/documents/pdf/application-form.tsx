import { Document, Image, Page, Text, View } from '@react-pdf/renderer'
import {
  APPLICATION_QUESTION_FIELDS,
  type ApplicationField,
  applicationPrivacyNotice,
  type BrandColours,
  type FormSnapshot,
  KYC_SOURCE_OF_FUNDS_LABELS,
  KYC_SOURCES_OF_FUNDS,
} from '@vento/shared'
import type { ReactNode } from 'react'
import { DOCUMENT_FONT } from './render'
import { INK, MUTED } from './theme'

// The blank application form (Sales slice 4 plan §9, design note `application-form.md` §6): A4,
// filled in with a pen, so toner-light (a letterhead and thin brand rules, no full-bleed band),
// with generous writing space and boxes for the ID number and dates. Sections and their order
// match the online form; the company's optional questions come from the same shared field list.
// No personal data, no link, no QR, no file-type words. Every text sets its own lineHeight
// (commit 8fe9013); headings keep their first lines (minPresenceAhead).

export type ApplicationFormPdfLogo = {
  data: Buffer
  format: 'png' | 'jpg'
  width: number
  height: number
}

export type ApplicationFormPdfProps = {
  company: { name: string; rcNumber: string | null }
  colours: BrandColours
  /** The brand's contact block (address, phone, email), each only when set. */
  contact: { address: string | null; phone: string | null; email: string | null }
  logo: ApplicationFormPdfLogo | null
  /** "Victoria Gardens Phase 2" when printed from a project; null from Settings. */
  projectName: string | null
  form: FormSnapshot
}

const SIDE = 42.5 // 15 mm
const CONTENT = 595.28 - 2 * SIDE // 510 pt
const HALF = (CONTENT - 16) / 2 // two fields to a row
const LINE = 0.75

const type = {
  title: { fontSize: 22, fontWeight: 600, lineHeight: 1.2, letterSpacing: -0.2 },
  wordmark: { fontSize: 18, fontWeight: 600, lineHeight: 1.25 },
  company: { fontSize: 12, fontWeight: 600, lineHeight: 1.25 },
  heading: { fontSize: 13, fontWeight: 600, lineHeight: 1.25 },
  body: { fontSize: 10, lineHeight: 1.45 },
  label: { fontSize: 9, fontWeight: 600, lineHeight: 1.3 },
  hint: { fontSize: 8.5, lineHeight: 1.35, color: MUTED },
  option: { fontSize: 10, lineHeight: 1.3 },
  // No lineHeight: react-pdf 4.9 drops a `render` text that has one (or inherits one).
  footer: { fontSize: 8, color: MUTED },
  contact: { fontSize: 9, lineHeight: 1.3, color: MUTED },
} as const

function logoBox(logo: ApplicationFormPdfLogo): { width: number; height: number } {
  const scale = Math.min(150 / logo.width, 44 / logo.height)
  return { width: logo.width * scale, height: logo.height * scale }
}

function Letterhead({ p }: { p: ApplicationFormPdfProps }) {
  const contact = [p.contact.address, p.contact.phone, p.contact.email].filter((v): v is string =>
    Boolean(v),
  )
  return (
    <View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', maxWidth: 300 }}>
          {p.logo ? (
            <Image
              src={{ data: p.logo.data, format: p.logo.format }}
              style={{ ...logoBox(p.logo), marginRight: 10 }}
            />
          ) : null}
          <Text style={p.logo ? type.company : type.wordmark}>{p.company.name}</Text>
        </View>
        <View style={{ alignItems: 'flex-end', maxWidth: 200 }}>
          {contact.map((line) => (
            <Text key={line} style={type.contact}>
              {line}
            </Text>
          ))}
        </View>
      </View>
      <View style={{ height: 3, backgroundColor: p.colours.primary, marginTop: 12 }} />
      <View style={{ height: 1, backgroundColor: p.colours.accent, marginTop: 1.5 }} />
    </View>
  )
}

function Footer({ p }: { p: ApplicationFormPdfProps }) {
  const left = [p.company.name, p.company.rcNumber].filter(Boolean).join(' · ')
  return (
    <View
      fixed
      style={{
        position: 'absolute',
        bottom: 22,
        left: SIDE,
        right: SIDE,
        borderTopWidth: 0.5,
        borderTopColor: MUTED,
        paddingTop: 5,
        flexDirection: 'row',
        justifyContent: 'space-between',
      }}
    >
      <Text style={{ ...type.footer, maxWidth: 400 }}>{left}</Text>
      <Text
        style={type.footer}
        render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`}
      />
    </View>
  )
}

function Section({
  title,
  accent,
  keep,
  children,
}: {
  title: string
  accent: string
  /** Short sections never break across pages. */
  keep?: boolean
  children: ReactNode
}) {
  return (
    <View wrap={!keep} style={{ marginTop: 24 }}>
      <View minPresenceAhead={120}>
        <View style={{ width: 24, height: 3, backgroundColor: accent, marginBottom: 6 }} />
        <Text style={{ ...type.heading, marginBottom: 12 }}>{title}</Text>
      </View>
      {children}
    </View>
  )
}

/** A label, 24 pt of writing space, a line; `lines` stacks more at a 24 pt pitch. */
function Field({
  label,
  width = CONTENT,
  lines = 1,
  hint,
}: {
  label: string
  width?: number
  lines?: number
  hint?: string
}) {
  return (
    <View wrap={false} style={{ width, marginBottom: 10 }}>
      <Text style={type.label}>{label}</Text>
      {hint ? <Text style={type.hint}>{hint}</Text> : null}
      {Array.from({ length: lines }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed writing lines, never reordered
        <View key={i} style={{ height: 24, borderBottomWidth: LINE, borderBottomColor: MUTED }} />
      ))}
    </View>
  )
}

function Row({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>{children}</View>
}

function TickBox() {
  return (
    <View
      style={{ width: 12, height: 12, borderWidth: LINE, borderColor: MUTED, marginRight: 6 }}
    />
  )
}

function Ticks({
  options,
  columns,
}: {
  options: readonly string[]
  /** Two columns for long lists; else one row that wraps. */
  columns?: 2
}) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 4, marginBottom: 6 }}>
      {options.map((label) => (
        <View
          key={label}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            height: 20,
            width: columns ? HALF : undefined,
            marginRight: columns ? 0 : 18,
          }}
        >
          <TickBox />
          <Text style={type.option}>{label}</Text>
        </View>
      ))}
    </View>
  )
}

function Choice({
  label,
  options,
  columns,
}: {
  label: string
  options: readonly string[]
  columns?: 2
}) {
  return (
    <View wrap={false} style={{ marginBottom: 6 }}>
      <Text style={type.label}>{label}</Text>
      <Ticks options={options} columns={columns} />
    </View>
  )
}

/** One character to a box, the boxes sharing their borders. */
function Boxes({
  count,
  width = 22,
  height = 26,
}: {
  count: number
  width?: number
  height?: number
}) {
  return (
    <View style={{ flexDirection: 'row' }}>
      {Array.from({ length: count }, (_, i) => (
        <View
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed boxes, never reordered
          key={i}
          style={{
            width,
            height,
            borderWidth: LINE,
            borderColor: MUTED,
            marginLeft: i === 0 ? 0 : -LINE,
          }}
        />
      ))}
    </View>
  )
}

/** "DD / MM / YYYY" as 2 + 2 + 4 boxes with slashes between. */
function DateBoxes() {
  const slash = <Text style={{ ...type.option, color: MUTED, marginHorizontal: 4 }}>/</Text>
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
      <Boxes count={2} width={18} height={22} />
      {slash}
      <Boxes count={2} width={18} height={22} />
      {slash}
      <Boxes count={4} width={18} height={22} />
      <Text style={{ ...type.hint, marginLeft: 8 }}>DD / MM / YYYY</Text>
    </View>
  )
}

function Attached({ text }: { text: string }) {
  return (
    <View wrap={false} style={{ marginBottom: 10 }}>
      <Text style={type.body}>{text}</Text>
      <Ticks options={['Attached']} />
    </View>
  )
}

function AboutYou({ accent }: { accent: string }) {
  return (
    <Section title="About you" accent={accent}>
      <Choice label="I am applying as" options={['An individual', 'A company']} />
      <Field label="Full name" />
      <Row>
        <Field label="Phone, with country code" width={HALF} />
        <Field label="Email" width={HALF} />
      </Row>
      <Field label="Country of residence" width={HALF} />
      <Field label="Home address" lines={3} />
      <View wrap={false}>
        <Text style={{ ...type.hint, marginTop: 4, marginBottom: 6 }}>
          If applying as a company:
        </Text>
        <Field label="Company name" />
        <Row>
          <Field label="RC number" width={HALF} />
          <Field label="Director's full name" width={HALF} />
        </Row>
        <Attached text="Attach a copy of your CAC certificate." />
      </View>
    </Section>
  )
}

function YourId({ accent }: { accent: string }) {
  return (
    <Section title="Your ID" accent={accent} keep>
      <Text style={{ ...type.hint, marginBottom: 6 }}>For a company, the director's ID.</Text>
      <Choice label="ID type" options={['NIN', 'International passport', "Driver's licence"]} />
      <Field label="Issuing country (passport only)" width={HALF} />
      <View style={{ marginBottom: 10 }}>
        <Text style={type.label}>NIN</Text>
        <Text style={type.hint}>One digit in each box.</Text>
        <View style={{ marginTop: 4 }}>
          <Boxes count={11} />
        </View>
      </View>
      <View style={{ marginBottom: 10 }}>
        <Text style={type.label}>Passport or driver's licence number</Text>
        <Text style={type.hint}>One letter or number in each box.</Text>
        <View style={{ marginTop: 4 }}>
          <Boxes count={20} />
        </View>
      </View>
      <View style={{ marginBottom: 10 }}>
        <Text style={type.label}>Expiry date (passport or licence)</Text>
        <DateBoxes />
      </View>
      <Attached text="Attach a photocopy of the page with your photo and number." />
    </Section>
  )
}

function WorkAndFunds({ accent }: { accent: string }) {
  return (
    <Section title="Work and funds" accent={accent}>
      <Field label="Occupation" />
      <Choice
        label="Where will the money for this purchase come from?"
        options={KYC_SOURCES_OF_FUNDS.map((s) => KYC_SOURCE_OF_FUNDS_LABELS[s])}
        columns={2}
      />
      <Field label="If other, tell us more" />
    </Section>
  )
}

function PublicOffice({ accent }: { accent: string }) {
  return (
    <Section title="Public office" accent={accent} keep>
      <Text style={type.label}>
        Do you (or the director) hold, or have you held, a senior public office, or are you close
        family or a close associate of someone who has?
      </Text>
      <Ticks options={['No', 'Yes']} />
      <Field label="Which role, and who holds it?" lines={2} />
    </Section>
  )
}

/** A company question's fields on paper: choices as tick boxes, the rest as lines. */
function QuestionField({ field }: { field: ApplicationField }) {
  if (field.kind === 'choice' && field.options) {
    return (
      <Choice
        label={field.label}
        options={field.options.map((o) => o.label)}
        columns={field.options.length > 4 ? 2 : undefined}
      />
    )
  }
  const label = field.optional ? `${field.label} (optional)` : field.label
  return <Field label={label} lines={field.kind === 'text' ? 2 : 1} />
}

function MoreAboutYou({ form, accent }: { form: FormSnapshot; accent: string }) {
  const asked = (
    Object.keys(APPLICATION_QUESTION_FIELDS) as (keyof typeof APPLICATION_QUESTION_FIELDS)[]
  ).filter((q) => form.questions[q])
  if (asked.length === 0) return null
  return (
    <Section title="More about you" accent={accent}>
      {asked.map((q) => (
        // A question's lines stay together (a joint applicant's four never split).
        <View key={q} wrap={false}>
          {APPLICATION_QUESTION_FIELDS[q].map((f) => (
            <QuestionField key={f.key} field={f} />
          ))}
          {q === 'jointApplicant' ? (
            <Text style={{ ...type.hint, marginBottom: 8 }}>
              We'll contact you about the joint applicant's own checks.
            </Text>
          ) : null}
        </View>
      ))}
    </Section>
  )
}

function Interest({ accent }: { accent: string }) {
  return (
    <Section title="What you're interested in (optional)" accent={accent} keep>
      <Row>
        <Field label="Unit or home type" width={HALF} />
        <Field label="Payment plan" width={HALF} />
      </Row>
    </Section>
  )
}

function Declaration({ p }: { p: ApplicationFormPdfProps }) {
  const c = p.colours
  return (
    <Section title="Declaration" accent={c.accent}>
      <View
        style={{
          backgroundColor: c.tint1,
          borderWidth: LINE,
          borderColor: c.tint3,
          borderRadius: 10,
          padding: 12,
        }}
      >
        <Text style={type.body}>{p.form.declaration}</Text>
      </View>
      {/* Kept with the signature, so nobody signs a page without the words it signs. */}
      <View minPresenceAhead={160} style={{ marginTop: 10 }}>
        <Text style={{ ...type.body, color: MUTED }}>
          {applicationPrivacyNotice(p.company.name, p.contact.email)}
        </Text>
      </View>
      <View wrap={false} style={{ marginTop: 16 }}>
        <View
          style={{ width: 240, height: 40, borderBottomWidth: LINE, borderBottomColor: MUTED }}
        />
        <Text style={{ ...type.label, marginTop: 4, marginBottom: 10 }}>Signature</Text>
        <Field label="Full name in capitals" />
        <Text style={type.label}>Date</Text>
        <DateBoxes />
      </View>
    </Section>
  )
}

export function ApplicationFormDocument(p: ApplicationFormPdfProps) {
  const accent = p.colours.accent
  return (
    <Document
      title={`${p.company.name} · Application to buy`}
      author={p.company.name}
      creator={p.company.name}
      producer={p.company.name}
      subject="Buyer application form"
    >
      <Page
        size="A4"
        style={{
          fontFamily: DOCUMENT_FONT,
          color: INK,
          paddingTop: 40,
          paddingBottom: 60,
          paddingHorizontal: SIDE,
          // Size only: a lineHeight here would reach the footer's page number and hide it.
          fontSize: type.body.fontSize,
        }}
      >
        <Letterhead p={p} />
        <Text style={{ ...type.title, marginTop: 18 }}>Application to buy</Text>
        {p.projectName ? (
          <Text style={{ ...type.body, marginTop: 4 }}>
            <Text style={{ fontWeight: 600 }}>Project: </Text>
            {p.projectName}
          </Text>
        ) : (
          <View style={{ marginTop: 8 }}>
            <Field label="Project" />
          </View>
        )}
        <View style={{ marginTop: 12 }}>
          {p.form.intro ? (
            <Text style={{ ...type.body, marginBottom: 6 }}>{p.form.intro}</Text>
          ) : null}
          <Text style={type.body}>
            Please write clearly in capital letters, using black or blue ink. Attach a clear
            photocopy of your ID.
          </Text>
        </View>
        <AboutYou accent={accent} />
        <YourId accent={accent} />
        <WorkAndFunds accent={accent} />
        <PublicOffice accent={accent} />
        <MoreAboutYou form={p.form} accent={accent} />
        <Interest accent={accent} />
        <Declaration p={p} />
        <Footer p={p} />
      </Page>
    </Document>
  )
}
