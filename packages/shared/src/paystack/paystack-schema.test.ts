import { describe, expect, it } from 'vitest'
import { collectionAccountLabel, gatewayAccountName } from '../payments/accounts-schema'
import { reminderFacts } from '../payments/reminder-words'
import { statementSnapshot } from '../payments/statement-schema'
import { letterOfOfferSnapshot } from '../sales/letters-schema'
import {
  keyLast4,
  modeOfKey,
  preparePaystackInput,
  SECRET_KEY_MESSAGE,
  secretKeyInput,
} from './paystack-schema'

// Finance slice 11 (plan §9, shared): the key format, the label both kinds of account get, and
// stored snapshots from before the slice still parsing.

const KEY = `sk_test_${'a1B2'.repeat(10)}`

describe('the secret key', () => {
  it('takes sk_test_ and sk_live_ keys, trimmed', () => {
    expect(secretKeyInput.parse(`  ${KEY}\n`)).toBe(KEY)
    expect(secretKeyInput.safeParse(KEY.replace('test', 'live')).success).toBe(true)
  })

  it('refuses a public key, another prefix, symbols, too short or too long', () => {
    for (const bad of [
      `pk_test_${'a'.repeat(40)}`,
      `sk_demo_${'a'.repeat(40)}`,
      `sk_test_${'a'.repeat(20)}-x`,
      'sk_test_abc',
      `sk_live_${'a'.repeat(93)}`,
      `sk_test_ ${'a'.repeat(40)}`,
    ]) {
      const r = secretKeyInput.safeParse(bad)
      expect(r.success).toBe(false)
      expect(r.error?.issues[0]?.message).toBe(SECRET_KEY_MESSAGE)
    }
  })

  it('never repeats a refused key in its error', () => {
    const planted = 'sk_test_PLANTEDsecret0000a91c-x'
    const base = {
      entityId: '01900000-0000-7000-8000-000000000001',
      secretKey: planted,
      settlementAccountId: '01900000-0000-7000-8000-000000000002',
    }
    const r = preparePaystackInput.safeParse(base)
    expect(r.success).toBe(false)
    expect(JSON.stringify(r.error?.issues)).not.toContain('PLANTED')
  })

  it('allows 100 characters in all and no more', () => {
    expect(secretKeyInput.safeParse(`sk_live_${'a'.repeat(92)}`).success).toBe(true)
  })

  it('reads the mode from the prefix and shows only the last 4', () => {
    expect(modeOfKey(KEY)).toBe('test')
    expect(modeOfKey(`sk_live_${'z'.repeat(40)}a91c`)).toBe('live')
    expect(modeOfKey('pk_live_x')).toBeNull()
    expect(keyLast4(`sk_live_${'z'.repeat(40)}a91c`)).toBe('a91c')
  })

  it('prepare takes no public key and nothing else', () => {
    const base = {
      entityId: '01900000-0000-7000-8000-000000000001',
      secretKey: KEY,
      settlementAccountId: '01900000-0000-7000-8000-000000000002',
    }
    expect(preparePaystackInput.safeParse(base).success).toBe(true)
    expect(preparePaystackInput.safeParse({ ...base, publicKey: 'pk_test_x' }).success).toBe(false)
  })
})

describe('collectionAccountLabel', () => {
  it('names a bank by its bank and last four digits', () => {
    expect(
      collectionAccountLabel({
        kind: 'bank',
        bankName: 'Wema Bank',
        accountName: 'Victoria Gardens Dev. Ltd',
        accountNumber: '0123456789',
      }),
    ).toBe('Wema Bank ··6789')
  })

  it('names a gateway by its own name, with no number', () => {
    expect(
      collectionAccountLabel({
        kind: 'gateway',
        bankName: 'Paystack',
        accountName: gatewayAccountName('Victoria Gardens Dev. Ltd'),
        accountNumber: null,
      }),
    ).toBe('Paystack · Victoria Gardens Dev. Ltd')
  })

  it('cuts a gateway name to 80 characters', () => {
    expect(gatewayAccountName('A'.repeat(100))).toHaveLength(80)
  })
})

describe('payment instructions stored before slice 11', () => {
  const instructions = {
    accounts: [{ bankName: 'Wema Bank', accountName: 'VGD', accountNumber: '0123456789' }],
    narration: 'Use SUB-0001 as the narration.',
    missing: false,
  }

  it('parse without a kind, and a virtual account parses with one', () => {
    const letter = letterOfOfferSnapshot.shape.paymentInstructions
    const statement = statementSnapshot.shape.paymentInstructions
    expect(letter.parse(instructions)).toEqual(instructions)
    expect(statement.parse(instructions)).toEqual(instructions)
    const virtual = {
      ...instructions,
      accounts: [{ ...instructions.accounts[0], kind: 'virtual' }, ...instructions.accounts],
    }
    expect(letter.parse(virtual).accounts[0]?.kind).toBe('virtual')
    expect(statement.safeParse({ ...instructions, accounts: [{ kind: 'bank' }] }).success).toBe(
      false,
    )
  })
})

describe('reminder facts stored before slice 11', () => {
  it('parse an account without the virtual flag', () => {
    const account = { bankName: 'Wema Bank', accountName: 'VGD', accountNumber: '0123456789' }
    const stored = reminderFacts.shape.account
    expect(stored.parse(account)).toEqual(account)
    expect(stored.parse({ ...account, virtual: true })).toMatchObject({ virtual: true })
  })
})
