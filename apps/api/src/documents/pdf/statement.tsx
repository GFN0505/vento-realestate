import { Document, Text, View } from '@react-pdf/renderer'
import {
  amountToSendLine,
  dueDateText,
  FX_RATE_SOURCE_LABELS,
  INSTALMENT_STATUS_LABELS,
  LETTER_PAYMENTS_MISSING,
  moneyText,
  RECEIPT_METHOD_LABELS,
  RESCHEDULE_WORDS,
  STATEMENT_WORDS,
  type StatementSnapshot,
  SUBSCRIPTION_STATUS_LABELS,
} from '@vento/shared'
import { fxRateText } from './format'
import { Band, Heading, LetterPage, type LetterPdfLogo, Line, PayAccounts } from './letter-parts'
import { INK, MUTED, RULE } from './theme'

// The statement of account (payments slice 4, Sales slice 7 plan §5): one sale's schedule with
// what was paid on each row, every receipt, the balance and what is overdue, as at one Lagos day.
// Drawn from its snapshot only, on the letter parts (decision 0037: the developer's band, the
// footer outside the body, so "Page n of N" is always printed). Held cash reads "receipt to
// follow" and nothing more (tipping-off): the snapshot carries no reason, so none can print.

export type StatementDocumentProps = { snapshot: StatementSnapshot; logo: LetterPdfLogo | null }

const CLOSED = new Set(['lapsed', 'cancelled', 'defaulted'])
const cell = { paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: RULE }
const head = { ...cell, borderBottomColor: INK }
const right = { textAlign: 'right' as const }
const bold = { fontWeight: 600 }

/** "SUB-0098 · statement as at 15 Dec 2026": the footer's label before the page number. */
export const statementLabel = (s: StatementSnapshot) =>
  `${s.subscriptionNumber} · statement as at ${dueDateText(s.asAt)}`

function Top({ s }: { s: StatementSnapshot }) {
  return (
    <>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 14 }}>
        <View>
          <Text style={{ fontSize: 17, lineHeight: 1.25, fontWeight: 600 }}>
            {STATEMENT_WORDS.title}
          </Text>
          {/* The as-at day, once: every status and figure below is as at it. */}
          <Text style={{ color: MUTED }}>
            {`${s.subscriptionNumber} · as at ${dueDateText(s.asAt)}`}
          </Text>
        </View>
      </View>
      <Text style={bold}>{s.buyer.name}</Text>
      {s.buyer.address ? <Text style={{ color: MUTED }}>{s.buyer.address}</Text> : null}
    </>
  )
}

function Sale({ s }: { s: StatementSnapshot }) {
  return (
    <>
      <Heading accent={s.brand.accent} keepWithNext>
        The sale
      </Heading>
      <Line label="Unit" value={`${s.unit.number} · ${s.project.name}, ${s.project.location}`} />
      <Line label="Payment plan" value={s.plan.name} />
      {CLOSED.has(s.saleStatus) ? (
        <Line label="Status" value={SUBSCRIPTION_STATUS_LABELS[s.saleStatus]} />
      ) : null}
      {s.fx ? (
        <Line
          label="Currency"
          value={`${s.currency}, fixed at ₦${fxRateText(s.fx.rate)}/${s.currency} (${FX_RATE_SOURCE_LABELS[s.fx.source]}, ${dueDateText(s.fx.date)})`}
        />
      ) : null}
    </>
  )
}

function Summary({ s }: { s: StatementSnapshot }) {
  const m = (v: string) => moneyText(v, s.currency)
  const { summary: t } = s
  const live = s.schedule.some((r) => r.status !== 'void')
  return (
    <>
      <Heading accent={s.brand.accent} keepWithNext>
        Summary
      </Heading>
      {/* An ended or lapsed sale has no live rows: its total would read ₦0.00. */}
      {live ? <Line label="Contract total" value={m(t.contractTotal)} /> : null}
      <Line label="Received" value={m(t.received)} />
      <Line label="Balance" value={m(t.balance)} strong />
      {t.overdue ? (
        <Line
          label="Overdue"
          value={`${m(t.overdue.amount)} · since ${dueDateText(t.overdue.since)} (${t.overdue.days === 1 ? '1 day' : `${t.overdue.days} days`})`}
          strong
        />
      ) : null}
      {t.credit !== '0.00' ? <Line label="Credit" value={m(t.credit)} /> : null}
      {s.ending ? (
        <Line
          label="Ended"
          value={`${SUBSCRIPTION_STATUS_LABELS[s.ending.kind]} on ${dueDateText(s.ending.endedOn)}`}
          strong
        />
      ) : null}
      {s.ending?.refund ? <Line label="Refund due" value={m(s.ending.refund.due)} /> : null}
      {s.ending?.refund && s.ending.refund.refunded !== '0.00' ? (
        <Line label="Refunded" value={m(s.ending.refund.refunded)} />
      ) : null}
      {t.nextDue ? (
        <Line
          label="Next due"
          value={`${m(t.nextDue.amount)} on ${dueDateText(t.nextDue.dueOn)}`}
        />
      ) : null}
      {/* After a reschedule: the schedule below is the current one, and nothing paid changed. */}
      {s.revisedOn ? (
        <Text style={{ marginTop: 6 }}>{RESCHEDULE_WORDS.statementLine(s.revisedOn)}</Text>
      ) : null}
    </>
  )
}

/** "Instalment 3 (part)": the paid part of a row a reschedule split. */
const scheduleLabel = (r: StatementSnapshot['schedule'][number]) =>
  r.part ? `${r.label} (${RESCHEDULE_WORDS.card.part})` : r.label

function Schedule({ s }: { s: StatementSnapshot }) {
  const m = (v: string) => moneyText(v, s.currency)
  return (
    <>
      <Heading accent={s.brand.accent} keepWithNext>
        Payment schedule
      </Heading>
      <View>
        {/* Repeats at the top of each page the table runs onto (a static row, no page number). */}
        <View fixed style={{ flexDirection: 'row', ...head }}>
          <Text style={{ flex: 2, ...bold }}>Payment</Text>
          <Text style={{ flex: 1.3, ...bold }}>Due</Text>
          <Text style={{ flex: 1.6, ...bold, ...right }}>Amount</Text>
          <Text style={{ flex: 1.6, ...bold, ...right }}>Paid</Text>
          <Text style={{ flex: 1.1, ...bold, ...right }}>Status</Text>
        </View>
        {s.schedule.map((r) => (
          <View
            key={`${r.label}-${r.dueOn}-${r.part}`}
            style={{ flexDirection: 'row', ...cell }}
            wrap={false}
          >
            <Text style={{ flex: 2 }}>{scheduleLabel(r)}</Text>
            <Text style={{ flex: 1.3 }}>{dueDateText(r.dueOn)}</Text>
            <Text style={{ flex: 1.6, ...right }}>{m(r.amount)}</Text>
            <Text style={{ flex: 1.6, ...right }}>{m(r.paid)}</Text>
            <Text
              style={{
                flex: 1.1,
                ...right,
                ...(r.status === 'overdue' ? bold : {}),
                color: r.status === 'void' ? MUTED : INK,
              }}
            >
              {INSTALMENT_STATUS_LABELS[r.status]}
            </Text>
          </View>
        ))}
      </View>
    </>
  )
}

function receiptWords(r: StatementSnapshot['receipts'][number]): string {
  if (r.state === 'to_follow') return STATEMENT_WORDS.toFollow
  const number = r.number ?? 'Payment'
  return r.state === 'reversed' && r.reversedOn
    ? `${number} · ${STATEMENT_WORDS.reversed(dueDateText(r.reversedOn))}`
    : number
}

function Received({ s }: { s: StatementSnapshot }) {
  const none = s.receipts.length === 0 && !s.opening
  return (
    <>
      <Heading accent={s.brand.accent} keepWithNext>
        Payments received
      </Heading>
      {none ? <Text style={{ color: MUTED }}>{STATEMENT_WORDS.noReceipts}</Text> : null}
      {s.opening ? (
        <Line
          label={STATEMENT_WORDS.opening(dueDateText(s.opening.asAt))}
          value={moneyText(s.opening.amount, s.currency)}
        />
      ) : null}
      {s.receipts.length ? (
        <View>
          {/* Repeats at the top of each page the list runs onto. */}
          <View fixed style={{ flexDirection: 'row', ...head }}>
            <Text style={{ flex: 1.3, ...bold }}>Received</Text>
            <Text style={{ flex: 3, ...bold }}>Receipt</Text>
            <Text style={{ flex: 1.4, ...bold }}>Method</Text>
            <Text style={{ flex: 1.6, ...bold, ...right }}>Amount</Text>
          </View>
          {s.receipts.map((r, i) => {
            const struck = r.state === 'reversed'
            const strike = struck ? { textDecoration: 'line-through' as const, color: MUTED } : {}
            return (
              // Receipts have no stable key beyond their order (held ones have no number yet).
              // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list, never reordered
              <View key={i} style={{ flexDirection: 'row', ...cell }} wrap={false}>
                <Text style={{ flex: 1.3, ...strike }}>{dueDateText(r.receivedOn)}</Text>
                <Text style={{ flex: 3, color: struck ? MUTED : INK }}>{receiptWords(r)}</Text>
                <Text style={{ flex: 1.4, ...strike }}>
                  {r.method ? RECEIPT_METHOD_LABELS[r.method] : ''}
                </Text>
                <Text style={{ flex: 1.6, ...right, ...strike }}>
                  {moneyText(r.amount, r.currency)}
                </Text>
              </View>
            )
          })}
        </View>
      ) : null}
    </>
  )
}

function HowToPay({ s }: { s: StatementSnapshot }) {
  const p = s.paymentInstructions
  return (
    <>
      <Heading accent={s.brand.accent} keepWithNext>
        How to pay
      </Heading>
      {p.missing ? <Text>{LETTER_PAYMENTS_MISSING}</Text> : null}
      {p.amountToSend && !p.missing ? (
        <Text style={{ fontWeight: 600, marginBottom: 4 }}>
          {amountToSendLine(p.amountToSend, s.currency)}
        </Text>
      ) : null}
      <PayAccounts
        accounts={p.accounts}
        reference={p.missing ? null : <Text style={{ marginTop: 4 }}>{p.narration}</Text>}
      />
      {p.payUrl ? (
        <Text style={{ marginTop: 4 }}>
          {p.payPage ? STATEMENT_WORDS.payOnline(p.payUrl) : STATEMENT_WORDS.payByCard(p.payUrl)}
        </Text>
      ) : null}
    </>
  )
}

export function StatementDocument({ snapshot: s, logo }: StatementDocumentProps) {
  const open = s.saleStatus === 'offered' || s.saleStatus === 'active'
  return (
    <Document
      title={`${s.subscriptionNumber} statement of account`}
      author={s.company.name}
      creator={s.company.name}
    >
      <LetterPage s={s} label={statementLabel(s)} isVoid={false}>
        <Band s={s} logo={logo} />
        <Top s={s} />
        <Sale s={s} />
        <Summary s={s} />
        <Schedule s={s} />
        <Received s={s} />
        {/* How to pay and the closing line stay together on one page. */}
        <View wrap={false}>
          {open && s.summary.balance !== '0.00' ? <HowToPay s={s} /> : null}
          <Text style={{ marginTop: 16, color: MUTED }}>
            {`If anything here doesn’t match your records, contact ${s.company.name}.`}
          </Text>
        </View>
      </LetterPage>
    </Document>
  )
}
