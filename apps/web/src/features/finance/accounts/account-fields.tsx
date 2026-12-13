import { type Currency, type Entity, NIGERIAN_BANKS } from '@vento/shared'
import type { ComponentProps } from 'react'
import { NativeSelect } from '@/components/native-select'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { LEGEND, RadioChips } from '@/features/vendors/pick-chips'
import { ACCOUNTS_COPY } from '../finance-words'
import { ABROAD, type AccountValues } from './account-values'

export const ACCOUNT_FORM_ID = 'account'
const fid = (key: string) => `${ACCOUNT_FORM_ID}-${key}`
const CURRENCIES: readonly Currency[] = ['NGN', 'USD', 'GBP', 'EUR']

type Props = {
  values: AccountValues
  problems: Record<string, string>
  companies: readonly Pick<Entity, 'id' | 'name'>[]
  /** A receipt names the account: bank, number and currency can't change. */
  frozen: boolean
  /** The company is fixed once the account exists. */
  editing: boolean
  onChange: (patch: Partial<AccountValues>) => void
}

/** The collection account sheet's fields (`pattern`: payments plan §8). */
export function AccountFields({ values, problems, companies, frozen, editing, onChange }: Props) {
  const abroad = values.bankCode === ABROAD
  return (
    <div className="flex flex-col gap-4">
      <Field id="entityId" label="Company" error={problems.entityId}>
        <NativeSelect
          {...common('entityId', problems.entityId)}
          value={values.entityId}
          disabled={editing}
          onChange={(e) => onChange({ entityId: e.target.value })}
        >
          <option value="">Choose a company</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field
        id="bankCode"
        label="Bank"
        hint={frozen ? 'A receipt names this account, so its bank and number stay.' : undefined}
        error={problems.bankCode}
      >
        <NativeSelect
          {...common('bankCode', problems.bankCode, frozen)}
          value={values.bankCode}
          disabled={frozen}
          onChange={(e) => {
            const bankCode = e.target.value
            // Leaving "Bank abroad" clears its typed name; choosing it starts it empty.
            onChange({ bankCode, bankName: '' })
          }}
        >
          <option value="">Choose a bank</option>
          {NIGERIAN_BANKS.map((b) => (
            <option key={b.code} value={b.code}>
              {b.name}
            </option>
          ))}
          <option value={ABROAD}>Bank abroad</option>
        </NativeSelect>
      </Field>
      {abroad && (
        <Field id="bankName" label="Bank name" error={problems.bankName}>
          <Input
            {...common('bankName', problems.bankName)}
            autoComplete="organization"
            value={values.bankName}
            disabled={frozen}
            placeholder="e.g. Barclays UK"
            onChange={(e) => onChange({ bankName: e.target.value })}
          />
        </Field>
      )}
      <Field id="accountName" label="Account name" error={problems.accountName}>
        <Input
          {...common('accountName', problems.accountName)}
          value={values.accountName}
          placeholder="e.g. Victoria Gardens Dev. Ltd"
          onChange={(e) => onChange({ accountName: e.target.value })}
        />
      </Field>
      <Field
        id="accountNumber"
        label="Account number"
        hint={abroad ? 'An IBAN or the account number, letters and digits.' : '10 digits'}
        error={problems.accountNumber}
      >
        <Input
          {...common('accountNumber', problems.accountNumber, true)}
          inputMode={abroad ? 'text' : 'numeric'}
          autoCapitalize={abroad ? 'characters' : 'off'}
          spellCheck={false}
          maxLength={abroad ? 42 : 13}
          value={values.accountNumber}
          disabled={frozen}
          placeholder={abroad ? 'GB29 NWBK 6016 1331 9268 19' : '0123456789'}
          onChange={(e) => onChange({ accountNumber: e.target.value })}
          className="tabular-nums tracking-wide"
        />
      </Field>
      {frozen ? (
        <div className="flex flex-col gap-1">
          <span className={LEGEND}>Currency</span>
          <p className="text-sm">
            <span className="font-semibold">{values.currency}</span>
            <span className="text-muted-foreground">
              {' '}
              · a receipt names this account, so it stays
            </span>
          </p>
        </div>
      ) : (
        <RadioChips
          id={fid('currency')}
          legend="Currency"
          options={CURRENCIES.map((c) => ({ value: c, label: c }))}
          value={values.currency}
          onChange={(currency) => onChange({ currency })}
        />
      )}
      <div className="flex items-start justify-between gap-4 rounded-lg border px-3.5 py-3">
        <div className="flex flex-col gap-0.5">
          <Label htmlFor={fid('showOnLetters')} className="font-semibold text-[13px]">
            {ACCOUNTS_COPY.shown}
          </Label>
          <p className="text-muted-foreground text-xs">
            Letters of offer list the company's accounts in the plan's currency, first added first.
          </p>
        </div>
        <Switch
          id={fid('showOnLetters')}
          checked={values.showOnLetters}
          onCheckedChange={(showOnLetters) => onChange({ showOnLetters })}
        />
      </div>
    </div>
  )
}

const common = (key: string, error?: string, hint = false) => ({
  id: fid(key),
  name: key,
  autoComplete: 'off',
  ...describedBy(fid(key), error, hint),
})

function Field({ id, ...rest }: Omit<ComponentProps<typeof LabeledField>, 'id'> & { id: string }) {
  return <LabeledField id={fid(id)} {...rest} />
}
