import { Text, View } from '@react-pdf/renderer'
import { NAVY, RULE, styles } from './theme'

// The developer's letterhead, shared by every document (decision 0037): the issuing company and
// its RC and TIN, under the group's name. Read from the document's snapshot only.

export type LetterheadCompany = {
  name: string
  rcNumber: string | null
  tin: string | null
  organizationName: string
}

/** "VH" from "Vento Homes Ltd": the mark beside the letterhead. */
function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter((w) => /^[A-Za-z]/.test(w))
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('')
}

export function Letterhead({ company }: { company: LetterheadCompany }) {
  const ids = [company.rcNumber, company.tin ? `TIN ${company.tin}` : null].filter(Boolean)
  return (
    <View
      style={{
        ...styles.row,
        alignItems: 'center',
        paddingBottom: 12,
        marginBottom: 16,
        borderBottomWidth: 1,
        borderBottomColor: RULE,
      }}
    >
      <View
        style={{
          width: 34,
          height: 34,
          borderRadius: 8,
          backgroundColor: NAVY,
          alignItems: 'center',
          justifyContent: 'center',
          marginRight: 10,
        }}
      >
        <Text style={{ color: '#FFFFFF', fontWeight: 600, fontSize: 12, lineHeight: 1.25 }}>
          {initials(company.organizationName)}
        </Text>
      </View>
      <View>
        <Text style={{ fontWeight: 600, fontSize: 12, lineHeight: 1.25 }}>
          {company.organizationName}
        </Text>
        <Text style={styles.muted}>{[company.name, ...ids].join(' · ')}</Text>
      </View>
    </View>
  )
}
