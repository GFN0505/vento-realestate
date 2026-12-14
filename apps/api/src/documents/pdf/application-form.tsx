import { Document, Image, Page, Text, View } from '@react-pdf/renderer'
import {
  type ApplicationField,
  type ApplicationStep,
  applicationPrivacyNotice,
  applicationStepsFor,
  type BrandColours,
  type FormSnapshot,
} from '@vento/shared'
import { DOCUMENT_FONT } from './render'
import { INK, MUTED, RULE } from './theme'

// The blank application form (Sales slice 4 plan §9): every field of the online form as labelled
// writing lines, for walk-ins and people who'd rather write. Drawn from the same step list the
// public page lays out (applicationStepsFor), so paper and screen can't ask different things.
// No personal data, no link; the developer's brand only (decision 0045). Text of 12 pt or more
// sets its own lineHeight (commit 8fe9013); headings keep their first lines (minPresenceAhead).

export type ApplicationFormPdfLogo = {
  data: Buffer
  format: 'png' | 'jpg'
  width: number
  height: number
}

export type ApplicationFormPdfProps = {
  company: { name: string; rcNumber: string | null; organizationName: string }
  colours: BrandColours
  /** The brand's contact email, for the privacy notice. */
  email: string | null
  logo: ApplicationFormPdfLogo | null
  /** "Victoria Gardens Phase 2" when printed from a project; null from Settings. */
  projectName: string | null
  form: FormSnapshot
}

const SIDE = 42.5 // 15 mm
const NIN_BOXES = 11

function logoBox(logo: ApplicationFormPdfLogo): { width: number; height: number } {
  const scale = Math.min(140 / logo.width, 34 / logo.height)
  return { width: logo.width * scale, height: logo.height * scale }
}

function Band({ p }: { p: ApplicationFormPdfProps }) {
  return (
    <View
      style={{
        backgroundColor: p.colours.primary,
        marginHorizontal: -SIDE,
        marginTop: -SIDE,
        paddingHorizontal: SIDE,
        paddingVertical: 16,
        marginBottom: 16,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
      }}
    >
      {p.logo ? (
        <View style={{ backgroundColor: '#FFFFFF', padding: 6, borderRadius: 4 }}>
          <Image src={{ data: p.logo.data, format: p.logo.format }} style={logoBox(p.logo)} />
        </View>
      ) : (
        <Text
          style={{ color: p.colours.onPrimary, fontSize: 15, lineHeight: 1.25, fontWeight: 600 }}
        >
          {p.company.organizationName}
        </Text>
      )}
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={{ color: p.colours.onPrimary, fontSize: 9, fontWeight: 600 }}>
          {p.company.name}
        </Text>
        {p.company.rcNumber ? (
          <Text style={{ color: p.colours.onPrimary, fontSize: 8 }}>{p.company.rcNumber}</Text>
        ) : null}
      </View>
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
        borderTopWidth: 1,
        borderTopColor: RULE,
        paddingTop: 6,
        flexDirection: 'row',
        justifyContent: 'space-between',
        fontSize: 7.5,
        color: MUTED,
      }}
    >
      <Text>{left}</Text>
      <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
    </View>
  )
}

function Heading({ title, accent }: { title: string; accent: string }) {
  return (
    <View
      minPresenceAhead={60}
      style={{ marginTop: 12, marginBottom: 4, flexDirection: 'row', alignItems: 'center' }}
    >
      <View style={{ width: 3, height: 11, backgroundColor: accent, marginRight: 6 }} />
      <Text style={{ fontSize: 10.5, fontWeight: 600 }}>{title}</Text>
    </View>
  )
}

function Label({ field }: { field: ApplicationField }) {
  return (
    <Text style={{ fontSize: 8.5, color: MUTED }}>
      {field.label}
      {field.optional ? ' (optional)' : ''}
      {whenNote(field)}
    </Text>
  )
}

/** Paper can't hide a field, so it says when one applies. */
function whenNote(field: ApplicationField): string {
  switch (field.when) {
    case 'individual':
      return ' (a person)'
    case 'company':
      return ' (a company)'
    case 'passport':
      return ' (passport only)'
    case 'id_expires':
      return ' (passport or licence)'
    case 'source_of_funds_other':
    case 'pep_yes':
    case 'heard_other':
      return ' (if so)'
    default:
      return ''
  }
}

function WritingLine({ height = 18 }: { height?: number }) {
  return <View style={{ height, borderBottomWidth: 0.75, borderBottomColor: INK }} />
}

function Box({ size = 9 }: { size?: number }) {
  return (
    <View
      style={{ width: size, height: size, borderWidth: 0.75, borderColor: INK, marginRight: 4 }}
    />
  )
}

function Ticks({ options }: { options: readonly { label: string }[] }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 4 }}>
      {options.map((o) => (
        <View
          key={o.label}
          style={{ flexDirection: 'row', alignItems: 'center', marginRight: 14, marginBottom: 3 }}
        >
          <Box />
          <Text>{o.label}</Text>
        </View>
      ))}
    </View>
  )
}

/** 11 boxes for a NIN, and a longer line for a passport or licence number. */
function IdNumber() {
  return (
    <View style={{ marginTop: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={{ width: 92, fontSize: 8.5, color: MUTED }}>NIN (11 digits)</Text>
        {Array.from({ length: NIN_BOXES }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed boxes, never reordered
          <Box key={i} size={16} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', marginTop: 6 }}>
        <Text style={{ width: 92, fontSize: 8.5, color: MUTED }}>Passport or licence</Text>
        <View style={{ flex: 1 }}>
          <WritingLine />
        </View>
      </View>
    </View>
  )
}

function FieldBody({ field }: { field: ApplicationField }) {
  switch (field.kind) {
    case 'choice':
      return field.options?.length ? <Ticks options={field.options} /> : <WritingLine />
    case 'yes_no':
      return <Ticks options={[{ label: 'Yes' }, { label: 'No' }]} />
    case 'id_number':
      return <IdNumber />
    case 'text':
      return (
        <>
          <WritingLine />
          <WritingLine />
        </>
      )
    case 'date':
      return <Text style={{ marginTop: 8, color: MUTED }}>DD / MM / YYYY</Text>
    case 'file':
      return <Text style={{ marginTop: 3 }}>Attach a copy to this form.</Text>
    default:
      return <WritingLine />
  }
}

/** The declaration's tick and typed name become a signature and a date on paper. */
function isScreenOnly(field: ApplicationField): boolean {
  return field.key === 'declarationConfirmed' || field.key === 'declarationName'
}

function Step({ step, accent }: { step: ApplicationStep; accent: string }) {
  const fields = step.fields.filter((f) => !isScreenOnly(f))
  if (fields.length === 0) return null
  return (
    <View>
      <Heading title={step.title} accent={accent} />
      {fields.map((field) => (
        <View key={field.key} wrap={false} style={{ marginBottom: 7 }}>
          <Label field={field} />
          <FieldBody field={field} />
        </View>
      ))}
    </View>
  )
}

function Declaration({ p }: { p: ApplicationFormPdfProps }) {
  return (
    <View wrap={false}>
      <Heading title="Declaration" accent={p.colours.accent} />
      <Text style={{ marginBottom: 10 }}>{p.form.declaration}</Text>
      <View style={{ flexDirection: 'row' }}>
        {['Full name', 'Signature', 'Date'].map((label, i) => (
          <View key={label} style={{ flex: i === 0 ? 2 : 1, marginRight: i < 2 ? 12 : 0 }}>
            <WritingLine height={24} />
            <Text style={{ fontSize: 8.5, color: MUTED, marginTop: 2 }}>{label}</Text>
          </View>
        ))}
      </View>
      <Text style={{ fontSize: 8, color: MUTED, marginTop: 12 }}>
        {applicationPrivacyNotice(p.company.name, p.email)}
      </Text>
    </View>
  )
}

export function ApplicationFormDocument(p: ApplicationFormPdfProps) {
  const steps = applicationStepsFor(p.form.questions).filter((s) => s.key !== 'declaration')
  const title = p.projectName ? `Application to buy · ${p.projectName}` : 'Application to buy'
  return (
    <Document title={`${p.company.name} application form`} author={p.company.name}>
      <Page
        size="A4"
        style={{
          fontFamily: DOCUMENT_FONT,
          fontSize: 9.5,
          color: INK,
          padding: SIDE,
          paddingBottom: 56,
          lineHeight: 1.4,
        }}
      >
        <Band p={p} />
        <Text style={{ fontSize: 16, lineHeight: 1.25, fontWeight: 600 }}>{title}</Text>
        {p.form.intro ? <Text style={{ marginTop: 6 }}>{p.form.intro}</Text> : null}
        <Text style={{ marginTop: 6, color: MUTED }}>
          Write in capitals. Attach a copy of your ID (and, for a company, its CAC certificate).
        </Text>
        {steps.map((step) => (
          <Step key={step.key} step={step} accent={p.colours.accent} />
        ))}
        <Declaration p={p} />
        <Footer p={p} />
      </Page>
    </Document>
  )
}
