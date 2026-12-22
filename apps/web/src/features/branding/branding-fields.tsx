import { brandColours, DEFAULT_PRIMARY, isHexColour } from '@vento/shared'
import type { ComponentProps } from 'react'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import type { TextKey } from './branding-values'
import { BRANDING_COPY } from './branding-words'
import { ColourField, DeepenedNote } from './colour-field'
import { BrandingSection } from './section'
import { BRANDING_FORM_ID, type BrandingForm } from './use-branding-form'

const fieldId = (key: string) => `${BRANDING_FORM_ID}-${key}`
const TAGLINE_MAX = 80

type Props = { form: BrandingForm; readOnly: boolean }

/** Colours, contact details, social handles and the tagline (board SetBranding, spec copy). */
export function BrandingFields({ form, readOnly }: Props) {
  return (
    <>
      <Colours form={form} readOnly={readOnly} />
      <BrandingSection title={BRANDING_COPY.contact} description={BRANDING_COPY.contactHint}>
        <div className="grid gap-4 @lg:grid-cols-2">
          <Text
            form={form}
            k="phone"
            readOnly={readOnly}
            type="tel"
            inputMode="tel"
            autoComplete="work tel"
            placeholder="+234 801 234 5678"
          />
          <Text
            form={form}
            k="email"
            readOnly={readOnly}
            type="email"
            inputMode="email"
            autoComplete="work email"
            placeholder="sales@yourcompany.ng"
          />
          <Text
            form={form}
            k="website"
            readOnly={readOnly}
            type="url"
            inputMode="url"
            autoComplete="url"
            placeholder="yourcompany.ng"
          />
        </div>
        <LabeledField
          id={fieldId('address')}
          label={BRANDING_COPY.address}
          error={form.problems.address}
        >
          <Textarea
            id={fieldId('address')}
            name="address"
            rows={2}
            autoComplete="street-address"
            value={form.values.address}
            readOnly={readOnly}
            onChange={(e) => form.set('address', e.target.value)}
            onBlur={() => form.blur('address')}
            {...describedBy(fieldId('address'), form.problems.address)}
          />
        </LabeledField>
      </BrandingSection>
      <BrandingSection title={BRANDING_COPY.social}>
        <div className="grid gap-4 @lg:grid-cols-2">
          <Text
            form={form}
            k="whatsapp"
            readOnly={readOnly}
            type="tel"
            inputMode="tel"
            autoComplete="off"
            placeholder="+234 801 234 5678"
          />
          <Text
            form={form}
            k="instagram"
            readOnly={readOnly}
            {...HANDLE}
            placeholder="@yourcompany"
          />
          <Text
            form={form}
            k="facebook"
            readOnly={readOnly}
            {...HANDLE}
            placeholder="yourcompany"
          />
          <Text
            form={form}
            k="xHandle"
            readOnly={readOnly}
            {...HANDLE}
            placeholder="@yourcompany"
          />
          <Text form={form} k="tiktok" readOnly={readOnly} {...HANDLE} placeholder="@yourcompany" />
        </div>
      </BrandingSection>
      <BrandingSection title={BRANDING_COPY.tagline}>
        <Text
          form={form}
          k="tagline"
          readOnly={readOnly}
          maxLength={TAGLINE_MAX}
          placeholder="Homes built to last"
          hint={`${BRANDING_COPY.taglineHint} ${form.values.tagline.length} of ${TAGLINE_MAX}.`}
        />
      </BrandingSection>
    </>
  )
}

function Colours({ form, readOnly }: Props) {
  const { primary, accent } = form.values
  const typedPrimary = isHexColour(primary.trim()) ? primary.trim().toUpperCase() : null
  const typedAccent = isHexColour(accent.trim()) ? accent.trim().toUpperCase() : null
  // Worked out here, as the server will: no round trip to say a colour gets deepened.
  const resolved = brandColours(typedPrimary, typedAccent)
  return (
    <BrandingSection title={BRANDING_COPY.colours}>
      <div className="grid gap-4 @lg:grid-cols-2">
        <ColourField
          id={fieldId('primary')}
          label={BRANDING_COPY.primary}
          hint={BRANDING_COPY.primaryHint}
          value={primary}
          fallback={DEFAULT_PRIMARY}
          error={form.problems.primary ?? null}
          disabled={readOnly}
          onChange={(v) => form.set('primary', v)}
          onBlur={() => form.blur('primary')}
        />
        <ColourField
          id={fieldId('accent')}
          label={BRANDING_COPY.accent}
          hint={BRANDING_COPY.accentHint}
          value={accent}
          fallback={resolved.primary}
          error={form.problems.accent ?? null}
          disabled={readOnly}
          onChange={(v) => form.set('accent', v)}
          onBlur={() => form.blur('accent')}
        />
      </div>
      {typedPrimary && resolved.primaryDeepened && (
        <DeepenedNote chosen={typedPrimary} used={resolved.primary} />
      )}
      {typedAccent && resolved.accentDeepened && (
        <DeepenedNote chosen={typedAccent} used={resolved.accent} />
      )}
    </BrandingSection>
  )
}

type TextProps = Omit<ComponentProps<typeof Input>, 'form'> & {
  form: BrandingForm
  k: TextKey
  readOnly: boolean
  hint?: string
}

/** Handles are typed as they are: no autofill, capitals or spelling fixes. */
const HANDLE = { autoComplete: 'off', autoCapitalize: 'none', spellCheck: false } as const

function Text({ form, k, readOnly, hint, ...input }: TextProps) {
  const id = fieldId(k)
  const error = form.problems[k]
  return (
    <LabeledField id={id} label={BRANDING_COPY[k]} hint={hint} error={error}>
      <Input
        id={id}
        name={k}
        value={form.values[k]}
        readOnly={readOnly}
        onChange={(e) => form.set(k, e.target.value)}
        onBlur={() => form.blur(k)}
        {...input}
        {...describedBy(id, error, Boolean(hint))}
      />
    </LabeledField>
  )
}
