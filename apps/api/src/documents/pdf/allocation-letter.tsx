import { Document, Text, View } from '@react-pdf/renderer'
import {
  type AllocationLetterSnapshot,
  Decimal,
  dueDateText,
  FX_RATE_SOURCE_LABELS,
  moneyText,
} from '@vento/shared'
import { fxRateText } from './format'
import {
  Band,
  Heading,
  type LetterDocumentProps,
  LetterPage,
  Line,
  letterLabel,
  Terms,
} from './letter-parts'
import { MUTED } from './theme'

// The allocation letter (slice 6 plan §5, board DocAllocation with the departures in §6): one A4
// page drawn from its snapshot only, in the developer's branding (decision 0045). It confirms the
// unit is the buyer's; it doesn't transfer title. The three clauses are fixed wording for the
// developer's lawyers to confirm (question 9), followed by the project's letter terms.

export const ALLOCATION_CLAUSES = [
  'This letter confirms which unit is yours. It does not transfer title; title passes by deed of assignment after full payment.',
  'If the contract of sale ends, this allocation is withdrawn.',
  'Keep this letter with your contract of sale.',
] as const

function Letter({ s }: { s: AllocationLetterSnapshot }) {
  const m = s.money
  const cur = m.currency
  const unitWords = [s.unit.typeName, `${s.unit.sizeSqm} sqm`, s.unit.block]
    .filter(Boolean)
    .join(' · ')
  return (
    <>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 14 }}>
        <View>
          <Text style={{ fontSize: 17, lineHeight: 1.25, fontWeight: 600 }}>
            Letter of allocation
          </Text>
          <Text style={{ color: MUTED }}>
            {s.number}
            {s.letterVersion > 1 ? ` · version ${s.letterVersion}` : ''} · {s.subscriptionNumber}
          </Text>
        </View>
        <Text style={{ color: MUTED }}>{dueDateText(s.issuedOn)}</Text>
      </View>
      <Text style={{ fontWeight: 600 }}>{s.buyer.name}</Text>
      {s.buyer.address ? <Text style={{ color: MUTED }}>{s.buyer.address}</Text> : null}
      <Text style={{ marginTop: 12 }}>Dear {s.buyer.name},</Text>
      <Text style={{ marginTop: 6 }}>
        Following your payments under {s.subscriptionNumber}, we confirm that the unit below is
        allocated to you.
      </Text>

      <Heading accent={s.brand.accent}>The unit</Heading>
      <Line label="Unit" value={`${s.unit.number} · ${unitWords}`} />
      <Line label="Project" value={`${s.project.name}, ${s.project.location}`} />
      {s.titleStage ? <Line label="Title" value={s.titleStage} /> : null}

      <Heading accent={s.brand.accent}>Payments so far</Heading>
      <Line label="Contract price" value={moneyText(m.contractPrice, cur)} />
      {m.fx ? (
        <Line
          label={`In naira at ₦${fxRateText(m.fx.rate)}/${cur} (${FX_RATE_SOURCE_LABELS[m.fx.source]}, ${dueDateText(m.fx.date)})`}
          value={moneyText(m.contractPriceNgn, 'NGN')}
        />
      ) : null}
      <Line label="Total payable" value={moneyText(m.contractTotal, cur)} />
      {/* Cleared figures: the % the allocation was made at (held AML cash doesn't count yet). */}
      <Line
        label={`Paid to date (${m.clearedPercentPaid}%)`}
        value={moneyText(m.cleared, cur)}
        strong
      />
      {new Decimal(m.held).greaterThan(0) ? (
        <Text style={{ color: MUTED, marginBottom: 4 }}>
          {moneyText(m.held, cur)} more is received, its receipt to follow.
        </Text>
      ) : null}
      <Line label="Balance" value={moneyText(m.balance, cur)} />
      {m.nextDue ? (
        <Line
          label="Next instalment"
          value={`${moneyText(m.nextDue.amount, cur)} by ${dueDateText(m.nextDue.dueOn)}`}
        />
      ) : null}
      <Text style={{ color: MUTED, marginTop: 4 }}>As at {dueDateText(m.asAt)}.</Text>

      <View style={{ marginTop: 12 }}>
        {ALLOCATION_CLAUSES.map((c, i) => (
          <Text key={c} style={{ marginBottom: 4 }}>
            {i + 1}. {c}
          </Text>
        ))}
      </View>
    </>
  )
}

function SignOff({ s }: { s: AllocationLetterSnapshot }) {
  return (
    <>
      <Text style={{ marginTop: 18 }}>Yours faithfully,</Text>
      <Text style={{ marginTop: 14, fontWeight: 600 }}>{s.issuedByName}</Text>
      <Text style={{ color: MUTED }}>For {s.company.name}</Text>
    </>
  )
}

export function AllocationLetterDocument({
  snapshot: s,
  logo,
  isVoid,
}: LetterDocumentProps<AllocationLetterSnapshot>) {
  return (
    <Document
      title={`${s.number} letter of allocation`}
      author={s.company.name}
      creator={s.company.name}
    >
      <LetterPage s={s} label={letterLabel(s)} isVoid={isVoid}>
        <Band s={s} logo={logo} />
        <Letter s={s} />
        <Terms s={s} />
        <SignOff s={s} />
      </LetterPage>
    </Document>
  )
}
